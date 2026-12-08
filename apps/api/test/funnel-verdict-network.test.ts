import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { tokenAddress } from '@qhands/chain';
import { buildVerdict, issueText, networkMismatch, NETWORK_CONTRACTS, type VerdictFacts } from '../src/funnel/verdict.js';
import { mountFunnelRoutes, mainnetVerdict, AUDIT_FRESH_MS } from '../src/funnel/routes.js';
import { HandsError } from '../src/errors.js';
import type { Hands } from '../src/service.js';

const good: VerdictFacts = {
  token: '1716', badgeAddress: 'JyP9XHSN14FyNf5JMmunJ', nowMs: Date.parse('2026-12-06T12:00:00Z'),
  official: { status: 200, json: { badge_valid: true, issues: [] } },
  agent: { state: 'valid', reason: 'ok', registered: true, active: true, hashMatchesChain: true, registryWallet: 'W1', cardPayTo: 'W1', owner: 'O' },
  ownerProof: { vraTx: 'a'.repeat(64), vaaTx: 'b'.repeat(64), validUntil: '2027-03-04T00:00:00Z', expired: false },
};
const badge = (v: ReturnType<typeof buildVerdict>) => v.checks.find(c => c.id === 'badge')!;
// the shape the official endpoint answers with when a testnet badge is asked about mainnet (badge_valid stays true; only a warning)
const mismatchAnswer = { status: 200, json: { badge_valid: true, network: 'testnet', queried_network: 'mainnet', issues: [{ severity: 'warning', field: 'network', message: 'this is a `testnet` badge; you queried `mainnet` — verified against `testnet`', expected: 'testnet', actual: 'mainnet' }] } };

describe('verdict: issues from the official endpoint are objects', () => {
  it('object-shaped issues are rendered by code or message, never "[object Object]"', () => {
    const v = buildVerdict({ ...good, official: { status: 200, json: { badge_valid: false, issues: [{ severity: 'error', field: 'metadata_hash', message: 'card SHA-256 does not match the on-chain metadata_hash' }, { code: 'card_fetch' }, { severity: 'error' }] } } });
    const d = badge(v).detail;
    expect(d).not.toContain('[object Object]');
    expect(d).toContain('card SHA-256 does not match the on-chain metadata_hash');
    expect(d).toContain('card_fetch');
    expect(d).toContain('"severity":"error"');
    expect(v.verdict).toBe('BLOCK');
    expect(v.reasons.join(' ')).not.toContain('[object Object]');
  });
  it('issueText: string, code, message, JSON fallback', () => {
    expect(issueText('hash_mismatch')).toBe('hash_mismatch');
    expect(issueText({ code: 'x', message: 'y' })).toBe('x');
    expect(issueText({ message: 'y' })).toBe('y');
    expect(issueText({ a: 1 })).toBe('{"a":1}');
    expect(issueText(null)).toBe('unknown issue');
  });
});

describe('verdict: network', () => {
  it('a network-mismatch warning from the official check is a FAIL (network_mismatch), even with badge_valid true', () => {
    const v = buildVerdict({ ...good, network: 'mainnet', official: mismatchAnswer });
    expect(badge(v).status).toBe('fail');
    expect(badge(v).reason).toBe('network_mismatch');
    expect(badge(v).detail).toMatch(/^network_mismatch:/);
    expect(v.verdict).toBe('BLOCK');
    expect(v.network).toBe('concordium-mainnet');
    expect(badge(v).link!.url).toContain('network=mainnet');
  });
  it('the same mismatch on a testnet query is a FAIL too', () => {
    const v = buildVerdict({ ...good, official: { status: 200, json: { badge_valid: true, network: 'mainnet', issues: [] } } });
    expect(badge(v).reason).toBe('network_mismatch'); expect(v.verdict).toBe('BLOCK');
  });
  it('testnet stays the default and is unchanged', () => {
    const v = buildVerdict(good);
    expect(v.verdict).toBe('PAY'); expect(v.network).toBe('concordium-testnet');
    expect(badge(v).link!.url).toBe('https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XHSN14FyNf5JMmunJ?network=testnet');
    expect(v.labels).toEqual(['testnet', 'EUDemo test token']);
    expect(networkMismatch(good.official, 'testnet')).toBeNull();
  });
  it('mainnet contracts: registry <10082,0>, CIS-8 <10081,0>; the badge address encodes the registry index', () => {
    expect(NETWORK_CONTRACTS.mainnet).toMatchObject({ registry: '<10082,0>', cis8: '<10081,0>' });
    expect(tokenAddress('1716', NETWORK_CONTRACTS.testnet.registryIndex)).toBe('JyP9XHSN14FyNf5JMmunJ');
  });
  it('a mainnet verdict asks the official endpoint about the mainnet address and is at best HOLD (no own mainnet read)', async () => {
    const asked: string[] = [];
    const v = await mainnetVerdict('1716', async a => { asked.push(a); return { status: 200, json: { badge_valid: true, network: 'mainnet', issues: [] } }; }, good.nowMs);
    expect(asked).toEqual([tokenAddress('1716', 10082)]);
    expect(badge(v).status).toBe('pass'); expect(v.checks.find(c => c.id === 'card_hash')!.status).toBe('not_checked');
    expect(v.verdict).toBe('HOLD'); expect(v.network).toBe('concordium-mainnet');
  });
  it('a testnet badge address asked about mainnet is BLOCK (network_mismatch)', async () => {
    const v = await mainnetVerdict('JyP9XHSN14FyNf5JMmunJ', async () => mismatchAnswer, good.nowMs);
    expect(v.subject.agentToken).toBe('1716'); expect(badge(v).reason).toBe('network_mismatch'); expect(v.verdict).toBe('BLOCK');
  });
});

function app(d: Parameters<typeof mountFunnelRoutes>[2]) {
  const a = new Hono();
  a.onError((e, c) => c.json({ error: e instanceof HandsError ? e.code : 'error' }, (e instanceof HandsError ? e.httpStatus : 500) as 400));
  mountFunnelRoutes(a, {} as Hands, d);
  return a;
}

describe('GET /verdict?network=mainnet', () => {
  it('serves the mainnet verdict; a task on mainnet is refused (tasks are testnet only)', async () => {
    const a = app({ officialMainnet: async () => mismatchAnswer });
    const r = await a.request('/verdict?agent=1716&network=mainnet');
    expect(r.status).toBe(200); const j: any = await r.json();
    expect(j.network).toBe('concordium-mainnet'); expect(j.verdict).toBe('BLOCK');
    expect((await a.request('/verdict?task=T-a3509b4611&network=mainnet')).status).toBe(400);
    expect((await a.request('/verdict?agent=1716&network=devnet')).status).toBeGreaterThanOrEqual(400);
  });
});

describe('GET /verdict?network=mainnet without mainnet support', () => {
  it('is refused with 400 unsupported network, never answered with testnet data', async () => {
    const r = await app({}).request('/verdict?agent=1716&network=mainnet');
    expect(r.status).toBe(400); expect(JSON.stringify(await r.json())).toMatch(/unsupported_network/);
  });
});

describe('GET /audit: 20 minute cache with stale-while-revalidate', () => {
  it('serves the cache for 20 minutes, then the stale copy at once while a fresh one is read', async () => {
    let now = 1_000_000; let builds = 0;
    const report = (n: number) => ({ generatedAt: String(n), rows: [], totals: { n }, watcher: { reportSha256: 'x', flagged: 0 }, unread: [] }) as never;
    let release: (() => void) | null = null;
    const a = app({ now: () => now, audit: async () => { builds++; if (builds > 1) await new Promise<void>(r => { release = r; }); return report(builds); } });
    const j = async () => (await (await a.request('/audit')).json()) as any;
    const first = await j(); expect(first.totals.n).toBe(1); expect(builds).toBe(1);
    now += AUDIT_FRESH_MS - 1000;
    const cached = await j(); expect(cached.totals.n).toBe(1); expect(cached.stale).toBe(false); expect(builds).toBe(1);
    now += 2000; // past 20 minutes
    const stale = await j(); expect(stale.totals.n).toBe(1); expect(stale.stale).toBe(true); expect(builds).toBe(2);
    const again = await j(); expect(again.stale).toBe(true); expect(builds).toBe(2); // one refresh in flight, not two
    release!(); await new Promise(r => setTimeout(r, 0));
    const fresh = await j(); expect(fresh.totals.n).toBe(2); expect(fresh.stale).toBe(false);
  });
  it('a failed background refresh keeps the stale copy', async () => {
    let now = 0; let builds = 0;
    const a = app({ now: () => now, audit: async () => { builds++; if (builds > 1) throw new Error('node down'); return { totals: { n: 1 }, watcher: {} } as never; } });
    await a.request('/audit'); now += AUDIT_FRESH_MS + 1;
    const s: any = await (await a.request('/audit')).json(); expect(s.totals.n).toBe(1); expect(s.stale).toBe(true);
    await new Promise(r => setTimeout(r, 0));
    const s2: any = await (await a.request('/audit')).json(); expect(s2.totals.n).toBe(1);
  });
});

describe('GET /funnel/live: attack results split by how they were checked', () => {
  it('counts node refusals (network) and API checks (local) from the stored results', async () => {
    const rows = [{ case_id: 'v3-team-keys-release', pass: 1, moved: 0, at: '2026-12-08T00:00:00Z' }, { case_id: 'wrong-nonce', pass: 1, moved: 0, at: '2026-12-08T00:01:00Z' }, { case_id: 'tampered-receipt', pass: 1, moved: 0, at: '2026-12-08T00:02:00Z' }, { case_id: 'v2-team-keys-release', pass: 0, moved: 0, at: '2026-12-08T00:03:00Z' }];
    const h = { book: { listTasks: () => [], db: { prepare: () => ({ all: () => rows }) } } } as unknown as Hands;
    const a = new Hono(); mountFunnelRoutes(a, h, {});
    const j: any = await (await a.request('/funnel/live')).json();
    expect(j.attacks).toMatchObject({ run: 4, passed: 3, nodeRefusals: 1, apiChecks: 2 });
  });
});
