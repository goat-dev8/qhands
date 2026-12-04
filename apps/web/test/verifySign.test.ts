import { describe, it, expect } from 'vitest';
import { fieldCheck, verifyBeforeSign, type Pending } from '../src/lib/verifySign';

const ctx = { myPub: 'w'.repeat(64), escrow: 'ESC', wageMicro: '1000000', workerAccount: 'ME' };
const release = (over: Record<string, unknown> = {}): Pending => ({ actionId: 'A', kind: 'release', digest: 'dd', rolesNeeded: ['worker'], signed: [], params: { sender: 'ESC', recipient: 'ME', micro: '1000000', numSignatures: 3, expirySec: Math.floor(Date.now() / 1000) + 600, ...over } });
describe('verify before signing (worker)', () => {
  it('accepts the honest release and refuses a changed recipient, amount, sender or signature count', () => {
    expect(fieldCheck(release(), ctx).ok).toBe(true);
    for (const o of [{ recipient: 'EVIL' }, { micro: '9000000' }, { sender: 'OTHER' }, { numSignatures: 1 }, { expirySec: 1 }]) expect(fieldCheck(release(o), ctx).ok, JSON.stringify(o)).toBe(false);
  });
  it('refuses an escrow without my key and any unexpected action kind', () => {
    const dep: Pending = { actionId: 'B', kind: 'escrow_deploy', digest: 'x', rolesNeeded: [], signed: [], params: { publicKeys: { agent: 'a', worker: 'z', verifierA: 'c', verifierB: 'd' }, digestHex: 'x', address: 'ESC' } };
    expect(fieldCheck(dep, ctx).ok).toBe(false);
    expect(fieldCheck({ ...dep, params: { ...dep.params, publicKeys: { ...dep.params.publicKeys, worker: ctx.myPub } } }, ctx).ok).toBe(true);
    expect(fieldCheck({ ...dep, kind: 'fund' }, ctx).ok).toBe(false);
  });
  it('refuses when the recomputed digest differs, signs when equal, and says so when it can only check fields', async () => {
    expect((await verifyBeforeSign(release(), ctx, async () => 'ee')).ok).toBe(false);
    expect(await verifyBeforeSign(release(), ctx, async () => 'DD')).toMatchObject({ ok: true, deep: 'recomputed' });
    expect(await verifyBeforeSign(release(), ctx, async () => { throw new Error('wasm unavailable'); })).toMatchObject({ ok: true, deep: 'fields-only' });
  });
});
