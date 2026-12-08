import { describe, it, expect } from 'vitest';
import { VerifierRefusal } from '@qhands/chain';
import { KeyStore, VerifierCore, issueRequestMac, V1_REQUEST_TTL_MS, type V1Port } from '../src/index.js';
import { FakeChain, fakeChainView, ADDR } from '../../api/test/fake-chain.js';
import { FakePolicy } from '../../api/test/fake-policy.js';

/** A fake V1 port that, like the real one, puts the context string into the anchored request's context. */
const fakeV1 = (log: { created: any[]; audited: any[] }): V1Port => ({
  createRequest: async o => { log.created.push(o); return { requestJson: { type: 'ConcordiumVerificationRequestV1', context: { given: [{ label: 'ConnectionID', context: o.connectionId }, { label: 'ContextString', context: o.contextString }] }, credentialStatements: [], transactionRef: 'aa'.repeat(32) }, vraTx: 'aa'.repeat(32) }; },
  audit: async o => { log.audited.push(o); return { ok: true, vraTx: 'aa'.repeat(32), vaaTx: 'bb'.repeat(32), holderAccount: ADDR.worker, residence: 'DK', validToMs: null, nodeVerified: true }; },
});
const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const mk = () => {
  const log = { created: [] as any[], audited: [] as any[] }; const chain = new FakeChain(); const policy = new FakePolicy(chain);
  return { log, policy, core: new VerifierCore(new KeyStore(Buffer.alloc(32, 7)), fakeChainView(chain), { policy, v1: fakeV1(log), requirePolicyAttest: true, now: () => new Date(T0) }) };
};
const code = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return e instanceof VerifierRefusal ? e.code : 'OTHER:' + String(e); } };
/** the presentation echoes the request context (as a wallet presentation does) */
const present = (requestJson: any) => ({ presentationContext: structuredClone(requestJson.context), verifiableCredential: [] });

describe('QHT1: task-bound Verify & Access presentation', () => {
  it('a request with taskId carries QHT1:<policyTaskId> in the anchored context and the record names the binding and the VRA/VAA txs', async () => {
    const t = mk(); const r = await t.core.createV1Request({ workerAccount: ADDR.worker, taskId: '41' });
    expect(t.log.created[0].contextString).toBe(`qhands-worker-onboarding|${ADDR.worker}|QHT1:41`);
    expect(r.taskBinding).toBe('QHT1:41');
    const out = await t.core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: r.requestJson, requestMac: r.requestMac, presentationJson: present(r.requestJson), taskId: '41' });
    expect(out).toMatchObject({ taskBinding: 'QHT1:41', vraTx: 'aa'.repeat(32), vaaTx: 'bb'.repeat(32), mode: 'V1' });
    expect(t.policy.calls.map(c => c.method)).toEqual(['record_worker']);
  });
  it('a presentation for another task is refused before any audit anchor or record', async () => {
    const t = mk(); const r = await t.core.createV1Request({ workerAccount: ADDR.worker, taskId: '41' });
    // request bound to 41, presented for task 42
    expect(await code(t.core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: r.requestJson, requestMac: r.requestMac, presentationJson: present(r.requestJson), taskId: '42' }))).toBe('task_mismatch');
    // presentation that names another task than the one asked for
    expect(await code(t.core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: r.requestJson, requestMac: r.requestMac, presentationJson: { presentationContext: { given: [{ label: 'ContextString', context: 'qhands-worker-onboarding|x|QHT1:7' }] } }, taskId: '41' }))).toBe('task_mismatch');
    // an unbound request presented as task-bound
    const plain = await t.core.createV1Request({ workerAccount: ADDR.worker });
    expect(await code(t.core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: plain.requestJson, requestMac: plain.requestMac, presentationJson: present(plain.requestJson), taskId: '41' }))).toBe('task_mismatch');
    // a request edited to name the task is not one this verifier issued
    const edited = structuredClone(plain.requestJson) as any; edited.context.given[1].context += '|QHT1:41';
    expect(await code(t.core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: edited, requestMac: plain.requestMac, presentationJson: present(edited), taskId: '41' }))).toBe('request_not_issued');
    expect(t.log.audited).toHaveLength(0); expect(t.policy.calls).toHaveLength(0);
    expect(await code(t.core.createV1Request({ workerAccount: ADDR.worker, taskId: 'T-abc' }))).toBe('bad_request');
  });
  it('without taskId the request and the record are unchanged (snapshot)', async () => {
    const t = mk(); const r = await t.core.createV1Request({ workerAccount: ADDR.worker });
    expect(t.log.created[0].contextString).toBe(`qhands-worker-onboarding|${ADDR.worker}`);
    expect(Object.keys(t.log.created[0]).sort()).toEqual(['connectionId', 'contextString', 'nonceHex']);
    expect(r).toEqual({ requestJson: r.requestJson, vraTx: 'aa'.repeat(32), requestMac: issueRequestMac((t.core as any).store.macKey('v1-request'), ADDR.worker, T0, r.requestJson), expiresAtMs: T0 + V1_REQUEST_TTL_MS });
    const out = await t.core.recordFromPresentation({ workerAccount: ADDR.worker, requestJson: r.requestJson, requestMac: r.requestMac, presentationJson: present(r.requestJson) });
    expect({ ...out, recordTx: '<tx>' }).toMatchInlineSnapshot(`
      {
        "expiresMs": 1804586400000,
        "mode": "V1",
        "recordTx": "<tx>",
        "residence": "DK",
        "vaaTx": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "vraTx": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }
    `);
  });
});

describe('verifier HTTP routes keep the new optional fields', () => {
  it('/attest passes disputeProof through; /v1/request and /v1/record pass taskId through; malformed values are refused', async () => {
    const { createVerifierApp } = await import('../src/app.js');
    const { signRequest } = await import('@qhands/chain');
    const SECRET = 'route-test-secret-0123456789';
    const seen: any[] = [];
    const echo = async (req: unknown) => { seen.push(req); return { ok: true }; };
    const app = createVerifierApp({ attest: echo, createV1Request: echo, recordFromPresentation: echo } as never, SECRET);
    const post = (path: string, o: unknown) => { const body = JSON.stringify(o); return app.request(path, { method: 'POST', body, headers: signRequest(SECRET, 'POST', path, body) }); };
    const dp = { signature: '11'.repeat(64), reasonSha256: '22'.repeat(32) };
    expect((await post('/attest', { taskId: 'T-1', policyTaskId: '41', kind: 'refund', reason: 'arbiter_refund', disputeProof: dp })).status).toBe(200);
    expect(seen.at(-1).disputeProof).toEqual(dp);
    expect((await post('/attest', { taskId: 'T-1', policyTaskId: '41', kind: 'refund', reason: 'arbiter_refund', disputeProof: { signature: 'xyz', reasonSha256: dp.reasonSha256 } })).status).toBe(400);
    expect((await post('/v1/request', { workerAccount: ADDR.worker, taskId: '41' })).status).toBe(200);
    expect(seen.at(-1)).toEqual({ workerAccount: ADDR.worker, taskId: '41' });
    expect((await post('/v1/request', { workerAccount: ADDR.worker })).status).toBe(200);
    expect(seen.at(-1)).toEqual({ workerAccount: ADDR.worker });
    expect((await post('/v1/request', { workerAccount: ADDR.worker, taskId: 'T-41' })).status).toBe(400);
    expect((await post('/v1/record', { workerAccount: ADDR.worker, requestJson: {}, requestMac: 'v1.x', presentationJson: {}, taskId: '41' })).status).toBe(200);
    expect(seen.at(-1).taskId).toBe('41');
  });
});

describe('dispute record: early refusal', () => {
  it('an arbiter refund request without any dispute record is refused before any key, contract or chain read', async () => {
    const t = mk();
    // unknown task, unreadable policy task: the refusal is still no_dispute_record, and nothing is sent
    expect(await code(t.core.attest({ taskId: 'T-never-provisioned', policyTaskId: '0', kind: 'refund', reason: 'arbiter_refund' }))).toBe('no_dispute_record');
    expect(await code(t.core.attest({ taskId: 'T-never-provisioned', policyTaskId: '0', kind: 'refund', reason: 'no_proof_by_deadline' }))).toBe('unknown_task');
    expect(t.policy.calls).toHaveLength(0);
  });
});
