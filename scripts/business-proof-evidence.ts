/**
 * Re-checks the business owner proof of an agent token from public data and writes evidence/business-proof-<token>-<time>.json (testnet).
 *   source /workspace/qhands/.tools/box-env.sh && pnpm tsx scripts/business-proof-evidence.ts 1716
 * Checks: the owner's designation signature against the owner account keys on chain; the designation names this token, owner and business
 * account; the QHB1 binding anchor on chain carries exactly 'QHB1' + the binding hash recomputed here; the VRA and VAA anchors exist.
 * Read-only: no key, no transaction.
 */
import { writeFileSync } from 'node:fs';
import { verifyControlOnChain, readAnchor, safeErr } from '@qhands/chain';
import { businessBindingHash, parseDesignation } from '../apps/api/src/demo/business-proof.js';

const API = process.env.QHANDS_API ?? 'https://qhands-api.onrender.com';
const token = process.argv[2] ?? '1716';
const r: any = await (await fetch(`${API}/agents/${token}/business-proof`)).json();
const p = r.businessProof;
if (!p) { console.error('no business proof recorded for token ' + token); process.exit(1); }
const d = parseDesignation(p.designation.message);
const sigCanon = JSON.stringify(p.designation.signature);
const sig = await verifyControlOnChain(p.owner, p.designation.message, p.designation.signature);
const binding = businessBindingHash({ token, owner: p.owner, business: p.businessAccount, legalName: p.legalName, legalCountry: p.legalCountry, vaaTx: p.vaaTx.hash, designationMessage: p.designation.message, designationSignature: sigCanon });
const bind = p.bindingTx ? await readAnchor(p.bindingTx.hash, Buffer.from('QHB1').toString('hex') + binding).catch(e => ({ found: false, matches: false, error: safeErr(e) })) : null;
const vra = await readAnchor(p.vraTx.hash).catch(() => ({ found: false }) as any), vaa = await readAnchor(p.vaaTx.hash).catch(() => ({ found: false }) as any);
const checks = {
  designationSignedByRegistryOwner: sig.ok && p.owner === r.registryOwner,
  designationNamesTokenOwnerBusiness: !!d && d.token === token && d.owner === p.owner && d.business === p.businessAccount,
  bindingHashRecomputed: binding === p.bindingHash,
  bindingAnchorOnChainMatches: !!bind?.found && !!bind.matches,
  requestAnchorVRAFound: !!vra.found, auditAnchorVAAFound: !!vaa.found,
  legalNameRevealed: typeof p.legalName === 'string' && p.legalName.length > 0,
};
const ev = { what: 'Business owner proof for agent ' + token + ': the registry owner account designated a business account in its own wallet (signMessage); that account revealed its business identity legal name with Concordium Verify & Access V1; the QHands verifier audited and anchored it; a QHB1 anchor binds it to the token.',
  honesty: p.simulatedIdentity ? 'Testnet: the business identity was issued by Test IDP (Business), an identity provider for simulated business identities. The legal name is test data entered at issuance, not checked against a company register.' : p.issuer,
  network: 'concordium-testnet', token, registryOwner: r.registryOwner, businessAccount: p.businessAccount, legalName: p.legalName, legalCountry: p.legalCountry, issuerIdp: p.issuerIdp, issuer: p.issuer,
  designation: p.designation, bindingHash: p.bindingHash, txs: { VRA: p.vraTx.hash, VAA: p.vaaTx.hash, QHB1: p.bindingTx?.hash ?? null },
  explorer: Object.fromEntries([['VRA', p.vraTx.hash], ['VAA', p.vaaTx.hash], ['QHB1', p.bindingTx?.hash]].filter(([, h]) => h).map(([k, h]) => [k, `https://ccdexplorer.io/testnet/transaction/${h}`])),
  validUntil: p.validUntil, checks, allPass: Object.values(checks).every(Boolean), recordedAt: new Date().toISOString() };
const f = `evidence/business-proof-${token}-${ev.recordedAt.replace(/[:.]/g, '-')}.json`; writeFileSync(f, JSON.stringify(ev, null, 1));
console.log(JSON.stringify({ checks, evidence: f })); process.exit(ev.allPass ? 0 : 1);
