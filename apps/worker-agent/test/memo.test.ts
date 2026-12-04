import { describe, it, expect } from 'vitest';
import * as sdk from '@concordium/web-sdk';
import { MemoExactConcordiumScheme, x402Memo } from '../src/client.js';
import { proofMessage, X402_MEMO_RE } from '../src/identity.js';

const ACC = '4oxgZoYZcjBmqJ5HBcUeZXE8A53zrNqRropQvbux5485RQWRRo';
describe('x402 payment memo (G9)', () => {
  it('x402Memo is QHX1:<sha256> and changes with the task and the nonce', () => {
    const a = x402Memo({ payerToken: '1722', workerToken: '1716', resource: '/r', task: { url: 'u' }, nonce: 'n1' });
    expect(a).toMatch(X402_MEMO_RE);
    expect(x402Memo({ payerToken: '1722', workerToken: '1716', resource: '/r', task: { url: 'v' }, nonce: 'n1' })).not.toBe(a);
    expect(x402Memo({ payerToken: '1722', workerToken: '1716', resource: '/r', task: { url: 'u' }, nonce: 'n2' })).not.toBe(a);
  });
  it('the PLT transfer built by the scheme carries the memo', () => {
    const memo = 'QHX1:' + 'ab'.repeat(32);
    const tx: any = new MemoExactConcordiumScheme({} as never, memo).buildPltTransfer(ACC, '50000', 'EUDemo', 6);
    const ops: any = sdk.Cbor.decode(tx.payload?.operations ?? tx.build?.().payload?.operations ?? (tx as any).payload.operations);
    const t = ops[0][sdk.TokenOperationType.Transfer];
    expect(Buffer.from(String(t.memo?.content ?? t.memo).split(',').map(Number)).toString('latin1')).toContain(memo);
  });
  it('the proof message signs the memo when present, and stays unchanged without one', () => {
    const base = { token: '1', nonce: 'n', expiresAt: 1, scheme: 'concordium-account' as const, controller: 'c', binding: { sender: 's', payTo: 'p', amount: '1', asset: 'EUDemo', resource: '/r' } };
    expect(proofMessage(base)).not.toContain('memo:');
    expect(proofMessage({ ...base, binding: { ...base.binding, memo: 'QHX1:x' } })).toMatch(/\nmemo:QHX1:x$/);
  });
});
