import type { Hono } from 'hono';
import { z } from 'zod';
import { ConsentLedger, canonicalQuestion, consentAnchorHex, consentCapMicro, consentRequired, questionHashHex, readAgent, verifyConsent, verifyWalletConsent, walletConsentMessage, type ConsentAnchorRead, type ConsentQuestion } from '@qhands/chain';
import { HandsError } from './errors.js';

const Question = z.object({
  v: z.literal(1).default(1),
  kind: z.enum(['hire_human', 'hire_agent']),
  agentToken: z.string().regex(/^\d+$/),
  task: z.string().min(3).max(500),
  wageMicro: z.string().regex(/^\d+$/),
  worker: z.string().min(1).max(200),
  deadline: z.string().datetime(),
});

export interface ConsentRouteDeps {
  ledger?: ConsentLedger;
  capMicro?: () => bigint;
  /** the owner account of an agent token, read from the finalized registry; a failed read throws */
  ownerOf?: (token: string) => Promise<string | null>;
  read?: (tx: string) => Promise<ConsentAnchorRead>;
  verifyControl?: Parameters<typeof verifyWalletConsent>[0]['verifyControl'];
  now?: () => number;
}

/**
 * Owner consent above a cap (QHC1 anchors).
 *   GET  /consent/cap                      the configured cap (micro EUDemo)
 *   POST /consent/questions                {kind, agentToken, task, wageMicro, worker, deadline} -> the exact question, its hash, the RegisterData hex the OWNER sends, and whether consent is required
 *   POST /consent/check                    {txHash, question} -> the same checks as redeem, without using the anchor up (404 consent_not_found until it is finalized)
 *   POST /consent/redeem                   {txHash, question} -> verifies the anchor on chain (exact question, sent from the owner account, fresh) and consumes it once
 * The API never holds the owner key: the owner anchors from their own account.
 */
export function mountConsentRoutes(app: Hono, d: ConsentRouteDeps = {}) {
  const ledger = d.ledger ?? new ConsentLedger();
  const cap = d.capMicro ?? (() => consentCapMicro());
  const ownerOf = d.ownerOf ?? (async (t: string) => { const a = await readAgent(t); if (!a.ok) throw new HandsError('registry_unknown', 503, 'The agent registry could not be read. This is not a verdict. Retry shortly.'); return a.value?.status === 'Active' ? a.value.ownerAccount : null; });
  app.get('/consent/cap', c => c.json({ capMicro: String(cap()), unit: 'micro EUDemo', rule: 'a wage strictly above the cap needs the owner consent anchor (QHC1); at or below the cap the agent acts alone' }));
  app.post('/consent/questions', async c => {
    const q = Question.parse(await c.req.json().catch(() => { throw new HandsError('bad_json', 400, 'Body must be JSON.'); })) as ConsentQuestion;
    const owner = await ownerOf(q.agentToken);
    if (!owner) throw new HandsError('agent_not_active', 404, 'That agent token is not registered or not active.');
    const h = questionHashHex(q);
    return c.json({ required: consentRequired(q.wageMicro, cap()), capMicro: String(cap()), question: q, canonical: canonicalQuestion(q), questionHash: h, anchorDataHex: consentAnchorHex(h), owner, howTo: 'The agent owner sends a RegisterData transaction with anchorDataHex from the owner account, then calls /consent/redeem with that transaction hash.' });
  });
  // wallet consent: the owner signs the exact question in their own Concordium wallet; verified against the keys the chain holds for the owner account
  app.post('/consent/wallet-message', async c => {
    const q = Question.parse(await c.req.json().catch(() => { throw new HandsError('bad_json', 400, 'Body must be JSON.'); })) as ConsentQuestion;
    const owner = await ownerOf(q.agentToken);
    if (!owner) throw new HandsError('agent_not_active', 404, 'That agent token is not registered or not active.');
    const issuedAt = new Date((d.now ?? Date.now)()).toISOString();
    return c.json({ required: consentRequired(q.wageMicro, cap()), capMicro: String(cap()), question: q, questionHash: questionHashHex(q), owner, issuedAt, message: walletConsentMessage(q, issuedAt), signWith: owner, validForMinutes: 60 });
  });
  app.post('/consent/wallet-verify', async c => {
    const b = z.object({ question: Question, issuedAt: z.string().datetime(), signature: z.record(z.string(), z.record(z.string(), z.string())), consume: z.boolean().optional() }).parse(await c.req.json().catch(() => { throw new HandsError('bad_json', 400, 'Body must be JSON.'); }));
    const q = b.question as ConsentQuestion;
    const owner = await ownerOf(q.agentToken);
    if (!owner) throw new HandsError('agent_not_active', 404, 'That agent token is not registered or not active.');
    const v = await verifyWalletConsent({ question: q, issuedAt: b.issuedAt, signature: b.signature as never, ownerAccount: owner, ledger, consume: b.consume === true, verifyControl: d.verifyControl, now: d.now?.() });
    if (!v.ok) throw new HandsError('consent_' + v.code, 403, v.reason);
    return c.json({ ok: true, questionHash: v.questionHash, owner: v.sender, issuedAt: v.issuedAt, checkedAgainst: "the keys the chain holds for the owner account (verifyControlOnChain)", consumed: b.consume === true });
  });
  // the consent page confirms its own anchor (finalized, exact question, sent from the owner account, fresh) WITHOUT using it up; the hire uses it once
  app.post('/consent/check', async c => {
    const b = z.object({ txHash: z.string(), question: Question }).parse(await c.req.json().catch(() => { throw new HandsError('bad_json', 400, 'Body must be JSON.'); }));
    const q = b.question as ConsentQuestion;
    const owner = await ownerOf(q.agentToken);
    if (!owner) throw new HandsError('agent_not_active', 404, 'That agent token is not registered or not active.');
    const v = await verifyConsent({ txHash: b.txHash, question: q, ownerAccount: owner, ledger, read: d.read, consume: false });
    if (!v.ok) throw new HandsError('consent_' + v.code, v.code === 'unreadable' ? 503 : v.code === 'not_found' ? 404 : 403, v.reason);
    return c.json({ ok: true, questionHash: v.questionHash, owner: v.sender, consumed: false, use: 'pass this transaction hash to the hire as consent_tx (REST: consentTx); it is used up by the first hire' });
  });
  app.post('/consent/redeem', async c => {
    const b = z.object({ txHash: z.string(), question: Question }).parse(await c.req.json().catch(() => { throw new HandsError('bad_json', 400, 'Body must be JSON.'); }));
    const q = b.question as ConsentQuestion;
    const owner = await ownerOf(q.agentToken);
    if (!owner) throw new HandsError('agent_not_active', 404, 'That agent token is not registered or not active.');
    const v = await verifyConsent({ txHash: b.txHash, question: q, ownerAccount: owner, ledger, read: d.read });
    if (!v.ok) throw new HandsError('consent_' + v.code, v.code === 'unreadable' ? 503 : 403, v.reason);
    return c.json({ ok: true, questionHash: v.questionHash, owner: v.sender, usedOnce: true });
  });
}
