import { describe, it, expect } from 'vitest';
import { ConsentLedger, consentRequired, verifyWalletConsent, walletConsentMessage, type ConsentQuestion } from '../src/consent.js';
import { signControl, verifyControlWithKeys } from '../src/control.js';
import { localKeySigner, newEdKey } from '../src/keys.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const Q: ConsentQuestion = { v: 1, kind: 'hire_human', agentToken: '1716', task: 'Is the shop open? @ Kiosk 55.6,12.5 r=300m', wageMicro: '2000000', worker: 'verified human near the place', deadline: '2026-12-06T10:00:00.000Z' };
const NOW = Date.parse('2026-12-05T10:00:00.000Z'); const ISSUED = '2026-12-05T09:55:00.000Z';

async function rig() {
  const k = newEdKey();
  const sign = (q: ConsentQuestion, issued = ISSUED) => signControl(OWNER, walletConsentMessage(q, issued), [localKeySigner(0, k.signingKey)]);
  // the chain's key structure for the owner account: key 0, threshold 1 (what verifyControlOnChain reads from a node)
  const verifyControl = async (a: string, m: string, s: any) => ({ ok: await verifyControlWithKeys(a, m, s, { 0: k.publicKey }, 1) });
  return { sign, verifyControl, other: newEdKey() };
}

describe('wallet-signed owner consent above the wage cap', () => {
  it('a wage above the cap needs consent, at or below it does not (the agent acts alone)', () => {
    expect(consentRequired(1_000_000n, 1_000_000n)).toBe(false); expect(consentRequired(2_000_000n, 1_000_000n)).toBe(true);
  });
  it('the signed text carries the agent, wage, deadline, task hash and question hash', () => {
    const m = walletConsentMessage(Q, ISSUED);
    expect(m).toMatch(/agent token: 1716/); expect(m).toMatch(/wage: 2000000 micro EUDemo/); expect(m).toMatch(/task sha256: [0-9a-f]{64}/); expect(m).toMatch(/question sha256: [0-9a-f]{64}/); expect(m).toMatch(/deadline: 2026-12-06/);
  });
  it('accepts a signature of exactly this question by the owner keys, once', async () => {
    const r = await rig(); const sig = await r.sign(Q); const ledger = new ConsentLedger();
    const v = await verifyWalletConsent({ question: Q, issuedAt: ISSUED, signature: sig, ownerAccount: OWNER, ledger, verifyControl: r.verifyControl, now: NOW });
    expect(v.ok).toBe(true);
    const again = await verifyWalletConsent({ question: Q, issuedAt: ISSUED, signature: sig, ownerAccount: OWNER, ledger, verifyControl: r.verifyControl, now: NOW });
    expect(again).toMatchObject({ ok: false, code: 'replayed' });
  });
  it('a dry check (consume false) does not use the consent up', async () => {
    const r = await rig(); const sig = await r.sign(Q); const ledger = new ConsentLedger();
    const args = { question: Q, issuedAt: ISSUED, signature: sig, ownerAccount: OWNER, ledger, verifyControl: r.verifyControl, now: NOW };
    expect((await verifyWalletConsent({ ...args, consume: false })).ok).toBe(true); expect((await verifyWalletConsent(args)).ok).toBe(true);
  });
  it('a changed wage, task, worker or deadline fails: the consent is bound to the exact hire', async () => {
    const r = await rig(); const sig = await r.sign(Q);
    for (const edit of [{ wageMicro: '2000001' }, { task: Q.task + ' x' }, { worker: 'someone else' }, { deadline: '2026-12-07T10:00:00.000Z' }, { agentToken: '1722' }]) {
      const v = await verifyWalletConsent({ question: { ...Q, ...edit }, issuedAt: ISSUED, signature: sig, ownerAccount: OWNER, ledger: new ConsentLedger(), verifyControl: r.verifyControl, now: NOW });
      expect(v, JSON.stringify(edit)).toMatchObject({ ok: false, code: 'wrong_signer' });
    }
  });
  it('a signature by a key the chain does not hold for the owner is refused', async () => {
    const r = await rig(); const stranger = newEdKey();
    const sig = await signControl(OWNER, walletConsentMessage(Q, ISSUED), [localKeySigner(0, stranger.signingKey)]);
    expect(await verifyWalletConsent({ question: Q, issuedAt: ISSUED, signature: sig, ownerAccount: OWNER, ledger: new ConsentLedger(), verifyControl: r.verifyControl, now: NOW })).toMatchObject({ ok: false, code: 'wrong_signer' });
  });
  it('an old or future-dated consent is refused', async () => {
    const r = await rig();
    const old = '2026-12-05T07:00:00.000Z'; const future = '2026-12-05T11:00:00.000Z';
    expect(await verifyWalletConsent({ question: Q, issuedAt: old, signature: await r.sign(Q, old), ownerAccount: OWNER, ledger: new ConsentLedger(), verifyControl: r.verifyControl, now: NOW })).toMatchObject({ ok: false, code: 'expired' });
    expect(await verifyWalletConsent({ question: Q, issuedAt: future, signature: await r.sign(Q, future), ownerAccount: OWNER, ledger: new ConsentLedger(), verifyControl: r.verifyControl, now: NOW })).toMatchObject({ ok: false, code: 'bad_time' });
  });
});
