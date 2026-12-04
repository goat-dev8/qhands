// @vitest-environment node
import { describe, it, expect } from 'vitest';
import * as sdk from '@concordium/web-sdk';
import { fieldCheck, verifyBeforeSign, verifyWalletTx, type Pending } from '../src/lib/verifySign';

// A real sponsored contract call, built and sponsor-signed the way the API does, then checked the way the worker's browser does before the wallet is asked.
const WORKER = '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3';
const SPONSOR = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ';
const PROOF = 'ab'.repeat(32);
const u64le = (n: number) => Buffer.from(new BigUint64Array([BigInt(n)]).buffer).toString('hex');
const baseCall = (method: string, paramHex: string, over: Record<string, unknown> = {}) => ({ sender: WORKER, method, paramHex, nonce: '7', expirySec: Math.floor(Date.now() / 1000) + 1200, energy: '10000', sponsor: SPONSOR, contract: '<13232,0>', ...over });
const build = (c: any) => sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: sdk.ContractAddress.create(13232n, 0n), receiveName: sdk.ReceiveName.fromString(`qhands_policy.${c.method}`), message: sdk.Parameter.fromHexString(c.paramHex) }, sdk.Energy.create(BigInt(c.energy)))
  .addMetadata({ sender: sdk.AccountAddress.fromBase58(c.sender), nonce: sdk.SequenceNumber.create(BigInt(c.nonce)), expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(c.expirySec)) }).addMultiSig(1n).addSponsor(sdk.AccountAddress.fromBase58(c.sponsor)).build();
const digestOf = async (c: any) => { let d: Uint8Array | undefined; try { await sdk.Transaction.sign(build(c) as any, { getSignatureCount: () => 1n, sign: async (dg: ArrayBuffer) => { d = new Uint8Array(dg); throw new Error('x'); } } as any); } catch (e) { if (!d) throw e; } return Buffer.from(d!).toString('hex'); };
const sponsored = async (c: any) => sdk.Transaction.toJSONString(await sdk.Transaction.sponsor(build(c) as any, sdk.buildBasicAccountSigner('11'.repeat(32))) as any);
const pending = async (kind: 'policy_accept' | 'policy_submit_proof', over: Record<string, unknown> = {}): Promise<Pending> => {
  const call = kind === 'policy_accept' ? baseCall('accept', u64le(5), over) : baseCall('submit_proof', u64le(5) + PROOF, over);
  return { actionId: 'A1', kind, digest: await digestOf(call), params: { call }, rolesNeeded: ['worker'], signed: [] };
};
const ctx = { myPub: 'w', escrow: 'ESC', wageMicro: '1000000', workerAccount: WORKER, policy: { contract: '<13232,0>', taskId: '5' }, proofSha256: PROOF };

describe('worker verifies its own contract calls (wallet path) before the wallet is asked', () => {
  it('accepts the honest accept and submit_proof (fields + recomputed digest) instead of refusing them as unknown actions', async () => {
    for (const k of ['policy_accept', 'policy_submit_proof'] as const) {
      const p = await pending(k);
      expect(fieldCheck(p, ctx)).toEqual({ ok: true });
      expect(await verifyBeforeSign(p, ctx)).toMatchObject({ ok: true, deep: 'recomputed' });
    }
  });
  it('refuses another sender, another entrypoint, another task, another contract, an unsponsored call, a wrong proof hash and an expired request', async () => {
    const a = await pending('policy_accept');
    const bad = (over: Record<string, unknown>) => fieldCheck({ ...a, params: { call: { ...a.params.call, ...over } } }, ctx).ok;
    expect(bad({ sender: SPONSOR })).toBe(false);
    expect(bad({ method: 'submit_proof' })).toBe(false);
    expect(bad({ paramHex: u64le(6) })).toBe(false);
    expect(bad({ contract: '<13225,0>' })).toBe(false);
    expect(bad({ sponsor: null })).toBe(false);
    expect(bad({ expirySec: 1 })).toBe(false);
    const s = await pending('policy_submit_proof');
    expect(fieldCheck(s, { ...ctx, proofSha256: 'cd'.repeat(32) }).ok).toBe(false);
    expect(fieldCheck(s, { ...ctx, proofSha256: null }).ok).toBe(false);
    expect(fieldCheck(a, { ...ctx, policy: null }).ok).toBe(false);
  });
  it('refuses when the service sends parameters that do not match its digest', async () => {
    const a = await pending('policy_accept');
    const tampered = { ...a, params: { call: { ...a.params.call, nonce: '8' } } };
    expect(await verifyBeforeSign(tampered, ctx)).toMatchObject({ ok: false, deep: 'recomputed' });
  });
  it('checks that the transaction handed to the wallet is exactly the call that was verified', async () => {
    const a = await pending('policy_accept');
    expect(await verifyWalletTx(await sponsored(a.params.call), a.digest)).toEqual({ ok: true });
    const other = await pending('policy_accept', { paramHex: u64le(9) });
    expect((await verifyWalletTx(await sponsored(other.params.call), a.digest)).ok).toBe(false);
    expect((await verifyWalletTx('not json', a.digest)).ok).toBe(false);
  });
});
