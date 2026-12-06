import { describe, it, expect } from 'vitest';
import { classifyOutflow, KNOWN_FLAGS, type OutflowFact, type WatchedTask, type WatchReaders } from '../src/funnel/watcher.js';

const A = 'a'.repeat(64), task: WatchedTask = { id: 'T-1', escrow: 'ESC', policyTaskId: '7', policyInstance: '<13232,0>', agentAccount: 'AGENT', workerAccount: 'WORKER' };
const out = (o: Partial<OutflowFact> = {}): OutflowFact => ({ tx: 'f'.repeat(64), from: 'ESC', to: 'WORKER', amountMicro: '1000000', memo: `HND1A:${A}`, finalizedOk: true, ...o });
const readers = (o: { method?: string; ok?: boolean; param?: string; status?: string; worker?: string | null; contract?: string } = {}): WatchReaders => ({
  readAttest: async () => ({ ok: o.ok ?? true, method: o.method ?? 'attest_release', policyTaskIdParam: o.param ?? '7', contract: o.contract ?? '<13232,0>', reject: null }),
  contractStatus: async () => ({ status: o.status ?? 'Released', worker: o.worker === undefined ? 'WORKER' : o.worker }),
});

describe('watcher: an outflow needs a matching contract decision', () => {
  it('release with HND1A memo, finalized attest, Released and the recorded worker is matched', async () => {
    const c = await classifyOutflow(out(), task, readers());
    expect(c.status).toBe('matched'); expect(c.decision?.attestTx).toBe(A);
  });
  it('a refund with HND1A memo to the agent, Refunded, is matched; to anyone else it is flagged', async () => {
    const r = readers({ method: 'attest_refund', status: 'Refunded' });
    expect((await classifyOutflow(out({ to: 'AGENT' }), task, r)).status).toBe('matched');
    expect((await classifyOutflow(out({ to: 'THIEF' }), task, r)).status).toBe('flagged');
  });
  it('the worker-pre-signed refund (QHR2 and QHR3) matches only for this task, to the agent, with Refunded', async () => {
    const r = readers({ status: 'Refunded' });
    expect((await classifyOutflow(out({ memo: 'QHR2:T-1', to: 'AGENT' }), task, r)).status).toBe('matched');
    expect((await classifyOutflow(out({ memo: 'QHR3:T-1', to: 'AGENT' }), task, r)).status).toBe('matched');
    expect((await classifyOutflow(out({ memo: 'QHR3:T-2', to: 'AGENT' }), task, r)).status).toBe('flagged');
    expect((await classifyOutflow(out({ memo: 'QHR3:T-1', to: 'AGENT' }), task, readers({ status: 'Released' }))).status).toBe('flagged');
  });
  it('flags: no memo, a memo without a finalized attest, another policy task, wrong contract state, wrong payee, unknown escrow, failed transfer', async () => {
    expect((await classifyOutflow(out({ memo: null }), task, readers())).status).toBe('flagged');
    expect((await classifyOutflow(out(), task, readers({ ok: false }))).status).toBe('flagged');
    expect((await classifyOutflow(out(), task, readers({ param: '8' }))).status).toBe('flagged');
    expect((await classifyOutflow(out(), task, readers({ contract: '<13225,0>' }))).status).toBe('flagged');
    expect((await classifyOutflow(out(), task, readers({ status: 'Accepted' }))).status).toBe('flagged');
    expect((await classifyOutflow(out({ to: 'THIEF' }), task, readers())).status).toBe('flagged');
    expect((await classifyOutflow(out(), undefined, readers())).status).toBe('flagged');
    expect((await classifyOutflow(out({ finalizedOk: false }), task, readers())).status).toBe('flagged');
    expect((await classifyOutflow(out(), task, { ...readers(), contractStatus: async () => null })).status).toBe('flagged');
  });
  it('the known E4b test transaction is flagged with its published explanation', async () => {
    const e4b = '7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401';
    const c = await classifyOutflow(out({ tx: e4b, memo: null, to: 'AGENT' }), undefined, readers());
    expect(c.status).toBe('flagged'); expect(c.reason).toContain(KNOWN_FLAGS[e4b]); expect(c.reason).toMatch(/E4b/);
  });
});

import { netOfAllowance, FAUCET_ALLOWANCE_MICRO } from '../src/funnel/ledger';
describe('ledger allowance', () => {
  it('subtracts the faucet allowance only from a funded escrow', () => {
    expect(netOfAllowance(FAUCET_ALLOWANCE_MICRO + 1_000_000n)).toBe(1_000_000n);
    expect(netOfAllowance(0n)).toBe(0n);
  });
});
