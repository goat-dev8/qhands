import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Attack from '../src/pages/Attack';
import { storedLabel, type AttackLive } from '../src/components/AttackScore';
import { runOneAtATime } from '../src/lib/attackRun';

const CASES = [
  { id: 'single-agent', group: 'One key alone (custody v1 escrow: 4 keys, threshold 3)', title: 'Agent key alone', expect: 'Rejected by the node', kind: 'live check', mechanism: 'network' },
  { id: 'wrong-nonce', group: 'Refused before the chain', title: 'Wrong nonce word in the proof', expect: 'Refused, no transaction built', kind: 'live check', mechanism: 'local' },
  { id: 'release-correct-set', group: 'The positive path', title: 'Verifier A + B + worker release the wage', expect: 'Accepted, worker holds 0 CCD', kind: 'recorded tx', mechanism: 'recorded' },
];
// each check gets its own server time, so the page must show two different times
const TIMES = ['2026-12-05T10:00:00Z', '2026-12-05T10:07:00Z'];

afterEach(() => { vi.unstubAllGlobals(); });

/** A fake API: records the order of runs and the most checks in flight at once. */
function stubApi() {
  const log: string[] = []; const gate = { inFlight: 0, max: 0 }; let n = 0;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(/^\/api/, '');
    if (path === '/demo/attacks') return json({ cases: CASES, evidence: null, note: 'test' });
    if (path === '/demo/attacks/live') return json({ liveCases: 2, run: 0, passed: 0, movedFunds: 0, oldestAt: null, newestAt: null, lastFullRunAt: null, byMechanism: { network: { cases: 1, run: 0, passed: 0, movedFunds: 0 }, local: { cases: 1, run: 0, passed: 0, movedFunds: 0 } } });
    const m = path.match(/^\/demo\/attack\/(.+)$/);
    if (m && init?.method === 'POST') {
      gate.inFlight++; gate.max = Math.max(gate.max, gate.inFlight);
      await new Promise(r => setTimeout(r, 10));
      gate.inFlight--;
      const c = CASES.find(x => x.id === m[1])!; log.push(c.id);
      const at = TIMES[n++];
      return json({ case: c.id, title: c.title, kind: c.kind, mechanism: c.mechanism, pass: true, verdict: c.mechanism === 'network' ? 'rejected by node' : 'refused', verdictText: 'node_rejected INVALID_ARGUMENT: Verification failed', dryRun: true, movedFunds: false, ms: 10, at, source: 'test', evidence: { file: null, txs: [] } });
    }
    return json({ error: 'not_found', message: 'not found' }, 404);
  }));
  return { log, gate };
}

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Attack /></MemoryRouter></QueryClientProvider>);

describe('/attack: Run all now', () => {
  it('runs the live checks one at a time and shows each result with its own time as it lands', async () => {
    const { log, gate } = stubApi();
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Run all now' });
    await waitFor(() => expect(btn).toBeEnabled());
    await userEvent.click(btn);
    await waitFor(() => expect(log).toEqual(['single-agent', 'wrong-nonce']));
    expect(gate.max).toBe(1);
    expect(await screen.findByTestId('checked-at-single-agent')).toHaveTextContent('checked 5 Dec 10:00 UTC');
    expect(screen.getByTestId('checked-at-wrong-nonce')).toHaveTextContent('checked 5 Dec 10:07 UTC');
    // the two groups are shown separately, with their counts
    expect(screen.getByRole('heading', { name: 'Network checks: 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Local checks: 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recorded transactions: 1' })).toBeInTheDocument();
    expect(screen.getByTestId('attack-score')).toHaveTextContent('2 of 2 behaved as expected');
  });
});

describe('stored result label', () => {
  const full: AttackLive = { liveCases: 34, run: 34, passed: 34, movedFunds: 0, oldestAt: '2026-12-04T10:00:00Z', newestAt: '2026-12-05T10:07:00Z', lastFullRunAt: '2026-12-05T10:07:00Z', byMechanism: { network: { cases: 28, run: 28, passed: 28, movedFunds: 0 }, local: { cases: 6, run: 6, passed: 6, movedFunds: 0 } } };
  it('says "last full run at" only when every live check has a stored result', () => {
    expect(storedLabel(full)).toBe('last full run at 5 Dec 10:07 UTC');
    expect(storedLabel({ ...full, run: 12, lastFullRunAt: null })).toBe('12 of 34 checks stored, newest at 5 Dec 10:07 UTC');
    expect(storedLabel({ ...full, run: 0, newestAt: null, lastFullRunAt: null })).toBe('no stored run yet');
  });
});

describe('runOneAtATime', () => {
  it('never starts a check before the previous one has finished', async () => {
    let inFlight = 0, max = 0; const seen: string[] = [];
    await runOneAtATime(['a', 'b', 'c'], async id => { inFlight++; max = Math.max(max, inFlight); await new Promise(r => setTimeout(r, 2)); seen.push(id); inFlight--; });
    expect(seen).toEqual(['a', 'b', 'c']); expect(max).toBe(1);
  });
});
