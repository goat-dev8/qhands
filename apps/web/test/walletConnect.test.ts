import { describe, it, expect } from 'vitest';
import { ensureWalletForAccount, walletSiteState, withWalletRetry, verifyWithConcordium } from '../src/lib/wallet';
import { realRunSteps } from '../src/lib/realRun';

const W = '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv', O = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
/** A fake Browser Wallet: `connected` is the list of accounts the site may use; requestAccounts() prompts (counted) only when it is empty. */
function fakeWallet(connected: string[], onPromptConnect: string[] | 'reject' = [W]) {
  const w: any = { prompts: 0, list: [...connected] };
  w.getMostRecentlySelectedAccount = async () => w.list[0];
  w.requestAccounts = async () => { if (w.list.length) return w.list; w.prompts++; if (onPromptConnect === 'reject') throw new Error('The user rejected the request'); w.list = [...onPromptConnect]; return w.list; };
  return w;
}

describe('wallet site connection is checked before any wallet call', () => {
  it('the passive state never prompts: not connected is reported as not connected', async () => {
    const w = fakeWallet([]);
    expect(await walletSiteState(w)).toEqual({ connected: false, accounts: [] }); expect(w.prompts).toBe(0);
    expect(await walletSiteState(fakeWallet([W, O]))).toEqual({ connected: true, accounts: [W, O] });
  });
  it('a saved account but a site the wallet does not have connected: runs the connect popup, then passes', async () => {
    const w = fakeWallet([]); const r = await ensureWalletForAccount(W, w);
    expect(r.ok).toBe(true); expect(w.prompts).toBe(1);
  });
  it('already connected with the saved account: passes without any popup', async () => {
    const w = fakeWallet([O, W]); expect((await ensureWalletForAccount(W, w)).ok).toBe(true); expect(w.prompts).toBe(0);
  });
  it('connected with other accounts only: refuses and names both sides', async () => {
    const r: any = await ensureWalletForAccount(W, fakeWallet([O]));
    expect(r.ok).toBe(false); expect(r.code).toBe('wallet_account_differs'); expect(r.message).toContain('3a822ptQ'); expect(r.message).toContain('4pppXVxa');
  });
  it('the user rejecting the connect popup is a clear refusal', async () => {
    const r: any = await ensureWalletForAccount(W, fakeWallet([], 'reject')); expect(r.code).toBe('wallet_not_connected'); expect(r.message).toMatch(/rejected/);
  });
  it('"Site is not whitelisted" from a wallet call: connect once, retry once, succeed', async () => {
    const w = fakeWallet([W]); let calls = 0;
    const out = await withWalletRetry(W, w, async () => { if (++calls === 1) { w.list = []; throw new Error('Site is not whitelisted'); } return 'sent'; });
    expect(out).toBe('sent'); expect(calls).toBe(2); expect(w.prompts).toBe(1);
  });
  it('other wallet errors are not retried', async () => {
    let calls = 0; await expect(withWalletRetry(W, fakeWallet([W]), async () => { calls++; throw new Error('User rejected'); })).rejects.toThrow('User rejected'); expect(calls).toBe(1);
  });
  it('a retry whose reconnect is rejected fails with the reason, without a second wallet call', async () => {
    const w = fakeWallet([W], 'reject'); let calls = 0;
    await expect(withWalletRetry(W, w, async () => { calls++; w.list = []; throw new Error('Site is not whitelisted'); })).rejects.toThrow(/rejected/);
    expect(calls).toBe(1);
  });
});

describe('Verify does not ask the verifier for a request unless the wallet is connected with the account', () => {
  const run = (w: any) => { const paths: string[] = []; return verifyWithConcordium(W, async (path: string) => { paths.push(path); return { status: 501, body: { message: 'stop here' } }; }, undefined, { ...w, requestVerifiablePresentationV1: async () => { throw new Error('not reached'); } }).then(r => ({ r, paths })); };
  it('site not connected and the popup rejected: refused, no request to the verifier (no anchor spent)', async () => {
    const { r, paths } = await run(fakeWallet([], 'reject')); expect(r).toMatchObject({ status: 'refused', code: 'wallet_not_connected' }); expect(paths).toEqual([]);
  });
  it('connected with another account only: refused, no request to the verifier', async () => {
    const { r, paths } = await run(fakeWallet([O])); expect(r).toMatchObject({ status: 'refused', code: 'wallet_account_differs' }); expect(paths).toEqual([]);
  });
  it('connected with the account: the verifier request is made', async () => {
    const { r, paths } = await run(fakeWallet([W])); expect(paths).toEqual(['/worker/verification/request']); expect(r.status).toBe('pending');
  });
  it('site not connected but the popup accepted: connect first, then the verifier request', async () => {
    const w = fakeWallet([]); const { paths } = await run(w); expect(w.prompts).toBe(1); expect(paths).toEqual(['/worker/verification/request']);
  });
});

describe('the Connect step reflects the wallet, not only the saved account', () => {
  it('a saved account the wallet does not report as connected leaves Connect open', () => {
    expect(realRunSteps(W, 'NONE', [], false).current).toBe(0);
    expect(realRunSteps(W, 'NONE', [], true).current).toBe(1);
    expect(realRunSteps(W, 'NONE', []).current).toBe(1);
    expect(realRunSteps(null, 'NONE', [], true).current).toBe(0);
  });
});
