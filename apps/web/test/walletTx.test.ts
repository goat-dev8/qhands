import { describe, it, expect } from 'vitest';
import { mayHaveLanded, pickUpWalletTx, withWalletTimeout, WalletTimeout, photoCheckWords, promptAlreadyOpen, proofHashFor } from '../src/lib/walletTx';

describe('wallet tx pick-up', () => {
  it('treats Duplicate nonce and timeouts as "may have landed", a decline as not', () => {
    expect(mayHaveLanded('RpcError: Duplicate nonce')).toBe(true);
    expect(mayHaveLanded('Request timed out')).toBe(true);
    expect(mayHaveLanded('User rejected the request')).toBe(false);
  });
  it('returns the hash the API found, retries on 404, never guesses on other errors', async () => {
    const calls: string[] = [];
    let n = 0;
    const post = async (p: string) => { calls.push(p); n++; return n < 3 ? { status: 404, body: { error: 'wallet_tx_not_found' } } : { status: 200, body: { tx: { hash: 'ab'.repeat(32) } } }; };
    expect(await pickUpWalletTx('T-1', post, { tries: 5, sleep: async () => {} })).toBe('ab'.repeat(32));
    expect(calls).toEqual(['/tasks/T-1/wallet-tx', '/tasks/T-1/wallet-tx', '/tasks/T-1/wallet-tx']);
    expect(await pickUpWalletTx('T-1', async () => ({ status: 422, body: { error: 'wallet_tx_mismatch' } }), { tries: 5, sleep: async () => {} })).toBeNull();
    expect(await pickUpWalletTx('T-1', async () => ({ status: 404, body: {} }), { tries: 2, sleep: async () => {} })).toBeNull();
  });
  it('a wallet that never answers times out; a prompt answer passes through', async () => {
    await expect(withWalletTimeout(new Promise<string>(() => {}), 20)).rejects.toBeInstanceOf(WalletTimeout);
    expect(await withWalletTimeout(Promise.resolve('tx'), 1000)).toBe('tx');
    await expect(withWalletTimeout(Promise.reject(new Error('User rejected')), 1000)).rejects.toThrow('User rejected');
  });
  it('names the four-part binding on the phone card, else only the hash; a mismatch is always a mismatch', () => {
    const ok = [1, 2, 3, 4].map(() => ({ ok: true }));
    expect(photoCheckWords({ match: true, binding: ok }, 'the hash matched')).toMatch(/capture link, the nonce word, the time window and the image/);
    expect(photoCheckWords({ match: true }, 'the hash matched')).toBe('the hash matched');
    expect(photoCheckWords({ match: true, binding: [...ok.slice(0, 3), { ok: false }] }, 'hash matches')).toBe('hash matches');
    expect(photoCheckWords({ match: false, binding: ok }, 'x')).toBe('MISMATCH');
  });
  it('recognises the wallet "another prompt is already open" error', () => {
    expect(promptAlreadyOpen('Another prompt is already open')).toBe(true); expect(promptAlreadyOpen('User rejected the request')).toBe(false);
  });
  it('proof hash for a phone-sealed photo: the page value first, else the server record from the upload, never a malformed one', async () => {
    const h = 'ab'.repeat(32);
    expect(await proofHashFor(h, async () => { throw new Error('not called'); })).toBe(h);
    expect(await proofHashFor(null, async () => ({ photo: { plaintextSha256: h } }))).toBe(h);
    expect(await proofHashFor(null, async () => ({ photo: null }))).toBeNull();
    expect(await proofHashFor(null, async () => ({ photo: { plaintextSha256: 'zz' } }))).toBeNull();
    expect(await proofHashFor(null, async () => { throw new Error('offline'); })).toBeNull();
  });
});
