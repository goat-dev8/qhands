import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { consentAnchorBytes, checkConsentAnchor, anchorConsentWithWallet, walletDeclined } from '../src/lib/wallet';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const q = { kind: 'hire_human', agentToken: '1716', task: 'Is the cafe open? @ Cafe Ruby 55.6761,12.5683 r=300m', wageMicro: '2000000', worker: 'verified human near the place', deadline: '2026-12-10T10:00:00.000Z' };
const canonical = (o: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]])));
const server = (question: Record<string, unknown> = { v: 1, ...q }) => {
  const c = canonical(question); const h = createHash('sha256').update(c).digest('hex');
  return { canonical: c, questionHash: h, anchorDataHex: Buffer.from('QHC1').toString('hex') + h };
};
/** A Browser Wallet stand-in: the site is connected with the owner account; sendTransaction records its arguments. */
function wallet(o: { decline?: boolean; accounts?: string[] } = {}) {
  const sent: any[] = [];
  const p = { getMostRecentlySelectedAccount: async () => (o.accounts ?? [OWNER])[0], requestAccounts: async () => o.accounts ?? [OWNER],
    sendTransaction: async (...a: any[]) => { if (o.decline) throw new Error('User rejected the request'); sent.push(a); return 'ab'.repeat(32); } };
  return { p, sent };
}

describe('consent anchor from the Browser Wallet', () => {
  it('the anchor bytes are "QHC1" + the 32-byte question hash', () => {
    const b = consentAnchorBytes('ab'.repeat(32));
    expect(b.length).toBe(36); expect(new TextDecoder().decode(b.slice(0, 4))).toBe('QHC1');
    expect(() => consentAnchorBytes('ab')).toThrow(/64 hex/);
  });
  it('re-derives the anchor in the browser from the question on the page', async () => {
    const s = server(); expect(await checkConsentAnchor(q, s)).toBe(s.anchorDataHex);
  });
  it('refuses when the server text is another question, the hash does not match, or the anchor bytes differ', async () => {
    await expect(checkConsentAnchor(q, server({ v: 1, ...q, wageMicro: '9000000' }))).rejects.toThrow(/not the question on this page/);
    const s = server();
    await expect(checkConsentAnchor(q, { ...s, questionHash: 'cd'.repeat(32) })).rejects.toThrow(/hash does not match/);
    await expect(checkConsentAnchor(q, { ...s, anchorDataHex: s.anchorDataHex.slice(0, -2) + '00' })).rejects.toThrow(/anchor data does not match/);
  });
  it('sends RegisterData (type 21) from the owner account with exactly the anchor bytes and returns the tx hash', async () => {
    const { p, sent } = wallet(); const s = server();
    expect(await anchorConsentWithWallet(OWNER, s.anchorDataHex, p)).toBe('ab'.repeat(32));
    expect(sent).toHaveLength(1);
    const [account, type, payload] = sent[0];
    expect(account).toBe(OWNER); expect(type).toBe(21);
    expect(Buffer.from(payload.data.data).toString('hex')).toBe(s.anchorDataHex);
  });
  it('a declined popup throws (nothing anchored) and is recognised as a decline', async () => {
    const { p, sent } = wallet({ decline: true });
    const e = await anchorConsentWithWallet(OWNER, server().anchorDataHex, p).catch(x => x);
    expect(walletDeclined(e)).toBe(true); expect(sent).toHaveLength(0);
  });
  it('refuses a site connected to another account, and data that is not a consent anchor, before any popup', async () => {
    const { p, sent } = wallet({ accounts: ['46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ'] });
    await expect(anchorConsentWithWallet(OWNER, server().anchorDataHex, p)).rejects.toThrow(/not 3a822ptQ/);
    await expect(anchorConsentWithWallet(OWNER, 'ab'.repeat(36), wallet().p)).rejects.toThrow(/not a QHC1/);
    expect(sent).toHaveLength(0);
  });
});
