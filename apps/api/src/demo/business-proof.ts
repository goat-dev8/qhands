import type { Hono } from 'hono';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { EXPLORER_TX } from '@qhands/chain';
import { HandsError } from '../errors.js';
import type { Hands } from '../service.js';

/**
 * Business owner proof for an agent token. Two halves, each signed by the account that has the right to say it:
 *  1. Designation: the REGISTRY OWNER account of the token signs, in its own wallet, a message naming one business account
 *     (Concordium signMessage; checked against the owner's on-chain keys, stored with the proof so anyone can re-check it).
 *  2. Business presentation: that business account answers a Verify & Access V1 request from the QHands verifier that asks a
 *     business identity (business identity providers only) to reveal its legal name and legal country. The verifier checks it with the
 *     node and anchors the request (VRA) and the audit record (VAA).
 * A binding anchor "QHB1" + sha256(token | owner | business account | legal name | legal country | VAA | designation) ties them.
 * Honesty: on testnet the business identity comes from "Test IDP (Business)", an identity provider that issues SIMULATED business
 * identities (the legal name is test data typed at issuance, not checked against a company register). The view says so.
 */
export const DESIGNATION_TTL_MS = 30 * 60_000;
export const designationMessage = (o: { token: string; owner: string; business: string; issuedAt: string }) =>
  ['QHands business owner designation v1', `agent token: ${o.token}`, `registry owner: ${o.owner}`, `business account: ${o.business}`, `issued: ${o.issuedAt}`, 'network: concordium-testnet'].join('\n');
export function parseDesignation(message: string): { token: string; owner: string; business: string; issuedAt: string } | null {
  const m = /^QHands business owner designation v1\nagent token: (\d{1,18})\nregistry owner: ([1-9A-HJ-NP-Za-km-z]{50})\nbusiness account: ([1-9A-HJ-NP-Za-km-z]{50})\nissued: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\nnetwork: concordium-testnet$/.exec(message);
  return m ? { token: m[1], owner: m[2], business: m[3], issuedAt: m[4] } : null;
}
/** Identity providers whose credentials carry business attributes on testnet, with an honest label. */
export function businessIssuerLabel(idp: number | null): string {
  if (idp === 2) return 'Test IDP (Business), identity provider 2 on testnet: the Concordium testnet route for company identities; it issues test business identities. The legal name is test data entered when the identity was created, not checked against a company register.';
  if (idp === 4) return 'Global FinReg Testnet, identity provider 4: the testnet business identity provider.';
  return `identity provider ${idp ?? 'unknown'} on testnet`;
}
const SigSchema = z.record(z.string().regex(/^\d{1,3}$/), z.record(z.string().regex(/^\d{1,3}$/), z.string().regex(/^[0-9a-f]{128}$/i)));
const canonSig = (s: Record<string, Record<string, string>>) => JSON.stringify(Object.fromEntries(Object.keys(s).sort().map(c => [c, Object.fromEntries(Object.keys(s[c]).sort().map(k => [k, s[c][k].toLowerCase()]))])));
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const businessBindingHash = (o: { token: string; owner: string; business: string; legalName: string; legalCountry: string | null; vaaTx: string; designationMessage: string; designationSignature: string }) =>
  sha(`qhands-business-binding/v1|${o.token}|${o.owner}|${o.business}|${o.legalName}|${o.legalCountry ?? ''}|${o.vaaTx}|${sha(o.designationMessage)}|${sha(o.designationSignature)}`);

type DesigRow = { token: string; owner: string; business: string; message: string; signature: string; issued_ms: number; at: string };
type ProofRow = { token: string; owner: string; business: string; legal_name: string; legal_country: string | null; issuer_idp: number | null; vra_tx: string; vaa_tx: string; expires_ms: number; designation_message: string; designation_signature: string; binding_hash: string; bind_tx: string | null; at: string };

export interface BusinessProofDeps {
  tokOf(raw: string): string;
  ownerOf(token: string): Promise<string>;
  /** shared V1 request budget (per account per UTC day, and global); throws 429 when used up, else counts one request */
  spendV1Request(account: string): void;
  perAccountPerDay: number;
  refusal(e: unknown): never;
}

export function mountBusinessProof(app: Hono, h: Hands, d: BusinessProofDeps) {
  const db = h.book.db;
  db.exec('CREATE TABLE IF NOT EXISTS business_designations (token TEXT NOT NULL, business TEXT NOT NULL, owner TEXT NOT NULL, message TEXT NOT NULL, signature TEXT NOT NULL, issued_ms INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (token, business))');
  db.exec('CREATE TABLE IF NOT EXISTS business_proofs (token TEXT NOT NULL, business TEXT NOT NULL, owner TEXT NOT NULL, legal_name TEXT NOT NULL, legal_country TEXT, issuer_idp INTEGER, vra_tx TEXT NOT NULL, vaa_tx TEXT NOT NULL, expires_ms INTEGER NOT NULL, designation_message TEXT NOT NULL, designation_signature TEXT NOT NULL, binding_hash TEXT NOT NULL, bind_tx TEXT, at TEXT NOT NULL, PRIMARY KEY (token, business))');
  const tx = (hash: string) => ({ hash, explorer: EXPLORER_TX(hash) });
  const desig = (token: string, business: string) => db.prepare('SELECT * FROM business_designations WHERE token = ? AND business = ?').get(token, business) as DesigRow | undefined;
  const lastDesig = (token: string) => db.prepare('SELECT * FROM business_designations WHERE token = ? ORDER BY at DESC LIMIT 1').get(token) as DesigRow | undefined;
  const proofRow = (token: string) => db.prepare('SELECT * FROM business_proofs WHERE token = ? ORDER BY at DESC LIMIT 1').get(token) as ProofRow | undefined;
  const view = (r: ProofRow | undefined) => (r ? {
    token: r.token, owner: r.owner, businessAccount: r.business, legalName: r.legal_name, legalCountry: r.legal_country, issuerIdp: r.issuer_idp, issuer: businessIssuerLabel(r.issuer_idp),
    simulatedIdentity: r.issuer_idp === 2, vraTx: tx(r.vra_tx), vaaTx: tx(r.vaa_tx), bindingTx: r.bind_tx ? tx(r.bind_tx) : null, bindingHash: r.binding_hash,
    designation: { message: r.designation_message, signature: JSON.parse(r.designation_signature), signedBy: r.owner, check: 'Concordium verifyMessageSignature(message, signature, accountInfo of the registry owner)' },
    validUntil: new Date(r.expires_ms).toISOString(), expired: r.expires_ms <= h.now().getTime(), at: r.at,
    what: 'The registry owner account of this agent signed, in its own wallet, a designation of one business account. That business account then showed a Concordium Verify & Access V1 presentation revealing the legal name and legal country of its business identity; the QHands verifier checked it with the node and anchored it (request VRA, audit VAA). The binding anchor ties owner, business account, legal name and audit to this agent token.',
  } : null);
  /** For other views (/agents/:token, owner-proof, MCP who_is_behind). */
  const businessProofOf = (token: string) => view(proofRow(token));
  const liveDesig = async (token: string, business: string) => {
    const r = desig(token, business); const owner = await d.ownerOf(token);
    if (!r) throw new HandsError('not_designated', 403, `The registry owner of token ${token} has not designated ${business.slice(0, 8)}…${business.slice(-6)}. Step 1 first: sign the designation with the owner account.`);
    if (r.owner !== owner) throw new HandsError('not_designated', 403, 'The designation was signed by an account that is no longer the registry owner. Sign it again with the current owner.');
    if (h.now().getTime() - r.issued_ms > 24 * 3600_000) throw new HandsError('designation_expired', 410, 'The designation is older than 24 hours. Sign a new one.');
    return { r, owner };
  };

  app.get('/agents/:token/business-proof', async c => {
    const token = d.tokOf(c.req.param('token')); const ld = lastDesig(token);
    return c.json({ token, registryOwner: await d.ownerOf(token).catch(() => null), perAccountPerDay: d.perAccountPerDay, designation: ld ? { businessAccount: ld.business, owner: ld.owner, at: ld.at } : null, businessProof: businessProofOf(token) });
  });
  /** Step 1a: the exact message the owner account signs (built here, so the wording and the time are fixed). */
  app.post('/agents/:token/business-proof/designation', async c => {
    const token = d.tokOf(c.req.param('token'));
    const b = z.object({ businessAccount: z.string().length(50) }).parse(await c.req.json().catch(() => ({})));
    const owner = await d.ownerOf(token);
    if (b.businessAccount === owner) throw new HandsError('bad_request', 400, 'The business account must be a different account from the registry owner (the owner designates it).');
    return c.json({ message: designationMessage({ token, owner, business: b.businessAccount, issuedAt: h.now().toISOString() }), signWith: owner });
  });
  /** Step 1b: the owner's wallet signature over that message, checked against the owner's keys on chain. */
  app.post('/agents/:token/business-proof/designate', async c => {
    const token = d.tokOf(c.req.param('token'));
    const b = z.object({ message: z.string().max(600), signature: SigSchema }).parse(await c.req.json().catch(() => ({})));
    const m = parseDesignation(b.message);
    if (!m) throw new HandsError('bad_designation', 400, 'The message is not a QHands designation message. Ask for a new one.');
    const owner = await d.ownerOf(token);
    if (m.token !== token) throw new HandsError('bad_designation', 400, `The message designates for token ${m.token}, not ${token}.`);
    if (m.owner !== owner) throw new HandsError('not_owner', 403, `Only the registry owner account of token ${token} (${owner.slice(0, 8)}…${owner.slice(-6)}) can designate a business account.`);
    if (m.business === owner) throw new HandsError('bad_request', 400, 'The business account must differ from the owner account.');
    const issuedMs = Date.parse(m.issuedAt); const now = h.now().getTime();
    if (issuedMs > now + 60_000 || now - issuedMs > DESIGNATION_TTL_MS) throw new HandsError('designation_expired', 410, 'The designation message is older than 30 minutes. Ask for a new one.');
    const v = await h.chain.verifyControl(owner, b.message, b.signature);
    if (!v.ok) throw new HandsError('bad_signature', 403, `The signature does not verify against the owner account's keys on chain (${v.reason ?? 'invalid'}).`);
    db.prepare('INSERT OR REPLACE INTO business_designations (token, business, owner, message, signature, issued_ms, at) VALUES (?,?,?,?,?,?,?)').run(token, m.business, owner, b.message, canonSig(b.signature), issuedMs, h.now().toISOString());
    return c.json({ status: 'designated', token, owner, businessAccount: m.business });
  });
  /** Step 2a: the anchored Verify & Access request for the designated business account (counts toward 3 per account per UTC day). */
  app.post('/agents/:token/business-proof/request', async c => {
    const token = d.tokOf(c.req.param('token'));
    const b = z.object({ account: z.string().length(50) }).parse(await c.req.json().catch(() => ({})));
    const { owner } = await liveDesig(token, b.account);
    if (!h.verifier.createBusinessRequest) throw new HandsError('v1_unavailable', 501, 'This API instance has no verifier with business proofs wired.');
    d.spendV1Request(b.account);
    try {
      const r = await h.verifier.createBusinessRequest({ account: b.account, context: `agent ${token} owner ${owner}` });
      return c.json({ status: 'ready', request: r.requestJson, requestMac: r.requestMac, expiresAtMs: r.expiresAtMs, vraTx: tx(r.vraTx), asks: 'The legal name and legal country of your business identity (revealed). Nothing else.' });
    } catch (e) { return d.refusal(e); }
  });
  /** Step 2b: the wallet's presentation; audited by the verifier (VAA), then bound to the token by a QHB1 anchor. */
  app.post('/agents/:token/business-proof/present', async c => {
    const token = d.tokOf(c.req.param('token'));
    const b = z.object({ account: z.string().length(50), request: z.unknown(), requestMac: z.string().max(200), presentation: z.unknown() }).parse(await c.req.json().catch(() => ({})));
    const { r: dg, owner } = await liveDesig(token, b.account);
    if (!h.verifier.auditBusinessPresentation) throw new HandsError('v1_unavailable', 501, 'This API instance has no verifier with business proofs wired.');
    let a; try { a = await h.verifier.auditBusinessPresentation({ account: b.account, requestJson: b.request, requestMac: b.requestMac, presentationJson: b.presentation }); } catch (e) { return d.refusal(e); }
    const bindingHash = businessBindingHash({ token, owner, business: b.account, legalName: a.legalName, legalCountry: a.legalCountry, vaaTx: a.vaaTx, designationMessage: dg.message, designationSignature: dg.signature });
    let bindTx: string | null = null;
    if (h.chain.anchorRaw) { const x = await h.chain.anchorRaw(Buffer.from('QHB1').toString('hex') + bindingHash, {}); if (!x.tx.ok) throw new HandsError('anchor_failed', 502, 'The business audit is anchored, but the binding anchor failed: ' + (x.tx.rejectReason ?? x.tx.status)); bindTx = x.tx.hash; }
    db.prepare('INSERT OR REPLACE INTO business_proofs (token, business, owner, legal_name, legal_country, issuer_idp, vra_tx, vaa_tx, expires_ms, designation_message, designation_signature, binding_hash, bind_tx, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(token, b.account, owner, a.legalName, a.legalCountry, a.issuerIdp, a.vraTx, a.vaaTx, a.expiresMs, dg.message, dg.signature, bindingHash, bindTx, h.now().toISOString());
    return c.json({ status: 'recorded', legalName: a.legalName, legalCountry: a.legalCountry, vraTx: tx(a.vraTx), vaaTx: tx(a.vaaTx), businessProof: businessProofOf(token) });
  });
  return { businessProofOf };
}
