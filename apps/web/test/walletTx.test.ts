import { describe, it, expect } from 'vitest';
import { mayHaveLanded, pickUpWalletTx, withWalletTimeout, WalletTimeout } from '../src/lib/walletTx';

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
});
