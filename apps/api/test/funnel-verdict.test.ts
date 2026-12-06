import { describe, it, expect } from 'vitest';
import { buildVerdict, decide, type VerdictFacts, type Check } from '../src/funnel/verdict.js';
import { fetchOfficialBadge } from '../src/funnel/gather.js';
import { RateLimiter } from '../src/funnel/ratelimit.js';
import { renderVerdict } from '../../mcp/src/verdict-tool.js';

const good: VerdictFacts = {
  token: '1716', badgeAddress: 'JyP9XHSN14FyNf5JMmunJ', nowMs: Date.parse('2026-12-06T12:00:00Z'),
  official: { status: 200, json: { badge_valid: true, issues: [] } },
  agent: { state: 'valid', reason: 'ok', registered: true, active: true, hashMatchesChain: true, registryWallet: 'W1', cardPayTo: 'W1', owner: 'O' },
  ownerProof: { vraTx: 'a'.repeat(64), vaaTx: 'b'.repeat(64), validUntil: '2027-03-04T00:00:00Z', expired: false },
};
const task = (over: Partial<NonNullable<VerdictFacts['task']>> = {}): NonNullable<VerdictFacts['task']> => ({
  id: 'T-1234567890', policyTaskId: '9', policyInstance: '<13232,0>', status: 'released', deadlineMs: Date.parse('2026-12-07T00:00:00Z'), workerAccount: 'WORKER', workerIsAgent: false, country: 'US',
  contract: { read: 'ok', status: 'Released', worker: 'WORKER', country: 'US' }, ...over,
});
const worker = { found: true, expiresMs: Date.parse('2027-03-04T00:00:00Z'), residence: 'US', vaaTx: 'c'.repeat(64), demoRecord: false };
const status = (v: ReturnType<typeof buildVerdict>, id: string) => v.checks.find(c => c.id === id)!.status;

describe('hire verdict: decision rule', () => {
  it('PAY only when every applicable check passes', () => {
    const v = buildVerdict(good);
    expect(v.verdict).toBe('PAY');
    expect(v.failClosed).toBe(true);
    expect(v.coverage.not_applicable.map(x => x.id)).toEqual(['worker_credential', 'contract_decision']);
  });
  it('a failed check is BLOCK, a warning or an unchecked check is HOLD', () => {
    const mk = (s: Check['status']): Check => ({ id: 'badge', title: 't', status: s, detail: 'd', source: 's' });
    expect(decide([mk('pass'), mk('fail')]).verdict).toBe('BLOCK');
    expect(decide([mk('pass'), mk('warn')]).verdict).toBe('HOLD');
    expect(decide([mk('pass'), mk('not_checked')]).verdict).toBe('HOLD');
    expect(decide([mk('not_applicable')]).verdict).toBe('HOLD');
    expect(decide([]).verdict).toBe('HOLD');
  });
  it('HTTP 429 from the official endpoint is not_checked and never a pass', () => {
    const v = buildVerdict({ ...good, official: { status: 429 } });
    expect(status(v, 'badge')).toBe('not_checked');
    expect(v.verdict).toBe('HOLD');
    expect(v.coverage.not_checked.map(x => x.id)).toContain('badge');
    expect(v.reasons.join(' ')).toMatch(/not checked/);
  });
  it('a 5xx, a timeout and an unexpected status are not_checked too', () => {
    for (const official of [{ status: 503 }, { error: 'timeout' }, { status: 302 }] as VerdictFacts['official'][]) expect(status(buildVerdict({ ...good, official }), 'badge')).toBe('not_checked');
  });
  it('badge_valid false is a failure (BLOCK)', () => {
    const v = buildVerdict({ ...good, official: { status: 200, json: { badge_valid: false, issues: ['hash_mismatch'] } } });
    expect(status(v, 'badge')).toBe('fail'); expect(v.verdict).toBe('BLOCK');
  });
  it('card hash differing from the chain, or a registry read that failed', () => {
    expect(buildVerdict({ ...good, agent: { ...good.agent, hashMatchesChain: false, state: 'invalid' } }).verdict).toBe('BLOCK');
    const u = buildVerdict({ ...good, agent: { ...good.agent, state: 'unknown', reason: 'registry read failed', hashMatchesChain: null } });
    expect(status(u, 'card_hash')).toBe('not_checked'); expect(u.verdict).toBe('HOLD');
  });
  it('payee binding: a card that asks for another wallet than the registry binds is BLOCK', () => {
    const v = buildVerdict({ ...good, agent: { ...good.agent, cardPayTo: 'EVIL' } });
    expect(status(v, 'payee_binding')).toBe('fail'); expect(v.verdict).toBe('BLOCK');
    expect(status(buildVerdict({ ...good, agent: { ...good.agent, registryWallet: null } }), 'payee_binding')).toBe('fail');
  });
  it('no owner proof is HOLD, not PAY', () => {
    const v = buildVerdict({ ...good, ownerProof: null }); expect(status(v, 'owner_proof')).toBe('warn'); expect(v.verdict).toBe('HOLD');
  });
});

describe('hire verdict: task checks', () => {
  it('a released task with a valid worker record and a matching payee is PAY', () => {
    const v = buildVerdict({ ...good, task: task(), worker });
    expect(v.verdict).toBe('PAY'); expect(v.subject.kind).toBe('task');
  });
  it('the contract worker differing from the recorded payee is BLOCK', () => {
    const v = buildVerdict({ ...good, task: task({ contract: { read: 'ok', status: 'Released', worker: 'SOMEONE_ELSE', country: 'US' } }), worker });
    expect(status(v, 'payee_binding')).toBe('fail'); expect(v.verdict).toBe('BLOCK');
  });
  it('an expired worker record and a wrong country are BLOCK', () => {
    expect(status(buildVerdict({ ...good, task: task(), worker: { ...worker, expiresMs: good.nowMs - 1 } }), 'worker_credential')).toBe('fail');
    const wrong = buildVerdict({ ...good, task: task(), worker: { ...worker, residence: 'DK' } });
    expect(status(wrong, 'worker_credential')).toBe('fail'); expect(wrong.checks.find(c => c.id === 'worker_credential')!.detail).toMatch(/WrongResidence/);
  });
  it('a missing worker record is BLOCK, an unreadable contract is not_checked (HOLD)', () => {
    expect(buildVerdict({ ...good, task: task(), worker: { found: false, reject: 'WorkerNotFound' } }).verdict).toBe('BLOCK');
    const u = buildVerdict({ ...good, task: task({ contract: { read: 'unreadable', why: 'node down' } }), worker: { found: false, unreadable: 'node down' } });
    expect(status(u, 'contract_decision')).toBe('not_checked'); expect(status(u, 'worker_credential')).toBe('not_checked'); expect(u.verdict).toBe('HOLD');
  });
  it('Refunded is BLOCK; an open task past its deadline is HOLD and says expired', () => {
    expect(buildVerdict({ ...good, task: task({ contract: { read: 'ok', status: 'Refunded', worker: 'WORKER', country: 'US' } }), worker }).verdict).toBe('BLOCK');
    const e = buildVerdict({ ...good, task: task({ status: 'escrow_funded', deadlineMs: good.nowMs - 1000, contract: { read: 'ok', status: 'Accepted', worker: 'WORKER', country: 'US' } }), worker });
    expect(e.verdict).toBe('HOLD'); expect(e.checks.find(c => c.id === 'contract_decision')!.detail).toMatch(/expired, not released/);
  });
  it('a TEAM DEMO worker record is labelled', () => {
    const v = buildVerdict({ ...good, task: task(), worker: { ...worker, demoRecord: true } });
    expect(v.labels).toContain('TEAM DEMO worker record');
  });
});

describe('official badge fetch', () => {
  const mkFetch = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('429 is returned as a status, not cached, and a network error becomes { error }', async () => {
    expect(await fetchOfficialBadge('addr-429', mkFetch(429))).toEqual({ status: 429, json: {} });
    const thrower = (async () => { throw new Error('boom'); }) as unknown as typeof fetch;
    expect('error' in (await fetchOfficialBadge('addr-err', thrower))).toBe(true);
    // a later 200 is not blocked by an earlier 429 (429 is never cached)
    expect((await fetchOfficialBadge('addr-429', mkFetch(200, { badge_valid: true }))) as { status: number }).toMatchObject({ status: 200 });
  });
});

describe('rate limit and MCP text', () => {
  it('limits per client and globally', () => {
    let t = 0; const l = new RateLimiter(2, 1000, 3, () => t);
    expect([l.take('a'), l.take('a'), l.take('a')]).toEqual([true, true, false]);
    expect(l.take('b')).toBe(true); expect(l.take('c')).toBe(false); // global ceiling 3
    t = 2000; expect(l.take('a')).toBe(true);
  });
  it('the MCP text names every check and what was not checked', () => {
    const txt = renderVerdict(buildVerdict({ ...good, official: { status: 429 } }) as never);
    expect(txt).toMatch(/Verdict: HOLD/); expect(txt).toMatch(/NOT CHECKED/); expect(txt).toMatch(/never a pass/);
  });
});
