import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Attack, { HireTable, hireRowState, KEY_GRID_LABEL, type CaseWithHire } from '../src/pages/Attack';
import type { RunState } from '../src/components/AttackList';

const ROWS: [string, string, string, string, 'lets it through' | 'refuses'][] = [
  ['no-badge-agent', 'An agent with no badge (token 999999) posts a task', 'agent_badge_invalid', 'API', 'refuses'],
  ['wallet-not-bound', 'The worker agent asks to be paid at a wallet the registry does not bind to it', 'payto_differs_from_card', 'API', 'lets it through'],
  ['wrong-residence', 'A worker verified as resident in US accepts a task for DK', 'WrongResidence (-15)', 'contract', 'lets it through'],
  ['self-dealing', 'The account that posted the task accepts it itself', 'SelfDealing (-16)', 'contract', 'lets it through'],
  ['wrong-nonce', 'The proof carries the wrong nonce word', 'wrong_nonce', 'photo check', 'lets it through'],
  ['old-photo', 'An old photo, taken before the nonce was issued', 'capture_before_nonce', 'photo check', 'lets it through'],
  ['duplicate-photo', 'The same photo is submitted for a second task', 'duplicate_photo', 'photo check', 'lets it through'],
  ['edited-receipt', 'The signed receipt is edited after signing (amount changed)', 'receipt_signature_invalid', 'API', 'lets it through'],
  ['replayed-refund', 'The pre-signed refund is replayed after the wage was released', 'Duplicate nonce', 'node', 'lets it through'],
  ['any-three-keys', 'Any 3 of the 4 escrow keys try to pay out', 'rejected_by_node', 'node', 'lets it through'],
  ['recipient-drift', 'The pre-signed refund would pay another account than the one that funds the escrow', 'refund_recipient_mismatch', 'API', 'lets it through'],
  ['funder-refund-no-fund-tx', 'A refund to an account other than the poster, without the funding transaction', 'bad_transfer', 'verifier', 'lets it through'],
  ['dispute-refund-unsigned', 'An arbiter refund without the hirer\'s signed rejection', 'no_dispute_record', 'verifier', 'lets it through'],
];
const RECORDED = new Set(['wrong-residence', 'self-dealing', 'replayed-refund']);
const CASES: CaseWithHire[] = [
  ...ROWS.map(([id, attack, expectCode, source, badgeCheck], i) => ({ id: `case-${id}`, group: 'One hire, attacked', title: attack, expect: expectCode, kind: RECORDED.has(id) ? 'recorded tx' as const : 'live check' as const, mechanism: RECORDED.has(id) ? 'recorded' as const : 'local' as const, hire: { n: i + 1, id, attack, expectCode, source, badgeCheck, badgeWhy: badgeCheck === 'refuses' ? 'the agent has no badge' : 'the badge check never sees this' } })),
  { id: 'v3-worker', group: 'Any 1, 2 or 3 of the 4 keys (custody v3 escrow: worker, worker B, verifier A, verifier B, threshold 4, no hirer key)', title: 'Worker key alone', expect: 'Rejected by the node', kind: 'live check', mechanism: 'network', keyGrid: true },
  { id: 'v2-single-agent', group: 'One key alone (custody v2 escrow: 5 keys, threshold 4)', title: 'Agent key alone', expect: 'Rejected by the node', kind: 'live check', mechanism: 'network', keyGrid: true },
  { id: 'pair-agent-worker', group: 'Any two keys (custody v1 escrow: 4 keys, threshold 3)', title: 'Agent + Worker', expect: 'Rejected by the node', kind: 'live check', mechanism: 'network', keyGrid: true },
];
const result = (id: string, code: string | undefined, pass = true, verdict = 'refused') => ({ status: 'done' as const, result: { case: id, title: id, kind: 'live check' as const, mechanism: 'local' as const, pass, verdict, verdictText: `${code}: x`, dryRun: true, movedFunds: false, ms: 1, at: '2026-12-09T10:00:00Z', source: 'test', evidence: { file: null, txs: [] }, ...(code ? { code } : {}) } });

const renderTable = (states: Record<string, RunState> = {}, cases = CASES) => {
  const run = vi.fn(), runMany = vi.fn();
  render(<HireTable cases={cases} states={states} run={run} runMany={runMany} />);
  return { run, runMany };
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('/attack: 13 attacks on one hire', () => {
  it('shows 13 numbered rows plus the key grid row, every row and every button with an accessible name', () => {
    renderTable();
    expect(screen.getByRole('heading', { name: '13 attacks on one hire' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: '13 attacks on one hire' });
    const body = within(table).getAllByRole('row').slice(1);
    expect(body).toHaveLength(14);
    for (const r of body) expect(r).toHaveAccessibleName();
    expect(screen.getByTestId('hire-row-key-grid')).toHaveAccessibleName(new RegExp(KEY_GRID_LABEL.replace(/[()']/g, '.')));
    for (const b of screen.getAllByRole('button')) expect(b).toHaveAccessibleName();
    expect(screen.getByRole('button', { name: 'Run attack 13: An arbiter refund without the hirer\'s signed rejection' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the record of attack 3: A worker verified as resident in US accepts a task for DK' })).toBeInTheDocument();
    // the badge column: only the no-badge row says the badge check also refuses
    expect(within(screen.getByTestId('hire-row-no-badge-agent')).getByText('badge check also refuses')).toBeInTheDocument();
    expect(within(screen.getByTestId('hire-row-dispute-refund-unsigned')).getByText('lets it through')).toBeInTheDocument();
    expect(screen.getAllByText('badge check also refuses')).toHaveLength(1);
  });

  it('a row turns green only on its expected code; a deliberately wrong expected value turns it red', () => {
    const states = { 'case-wrong-nonce': result('case-wrong-nonce', 'wrong_nonce') };
    renderTable(states);
    expect(screen.getByTestId('hire-row-wrong-nonce')).toHaveAttribute('data-state', 'pass');
    expect(screen.getByTestId('hire-state-wrong-nonce')).toHaveTextContent('refused as expected');
  });
  it('the same answer against a wrong expected value is red, and says what it answered', () => {
    const wrong = CASES.map(c => (c.hire?.id === 'wrong-nonce' ? { ...c, hire: { ...c.hire!, expectCode: 'out_of_radius' } } : c));
    renderTable({ 'case-wrong-nonce': result('case-wrong-nonce', 'wrong_nonce') }, wrong);
    const row = screen.getByTestId('hire-row-wrong-nonce');
    expect(row).toHaveAttribute('data-state', 'fail'); expect(row.className).toMatch(/bg-bad-tint/);
    expect(within(row).getByRole('status')).toHaveTextContent('Answered wrong_nonce; expected out_of_radius.');
    expect(hireRowState('out_of_radius', result('x', 'wrong_nonce'))).toBe('fail');
    expect(hireRowState('wrong_nonce', result('x', 'wrong_nonce', false))).toBe('fail');
    expect(hireRowState('wrong_nonce', result('x', undefined))).toBe('fail');
    expect(hireRowState('wrong_nonce', result('x', undefined, false, 'unavailable'))).toBe('not-checked');
    expect(hireRowState('wrong_nonce', { status: 'error', message: 'down' })).toBe('not-checked');
  });

  it('the key grid row expands into a table whose cells all have accessible names, and runs every key set', async () => {
    const { runMany } = renderTable({ 'v3-worker': result('v3-worker', 'rejected_by_node', true, 'rejected by node') });
    const toggle = screen.getByRole('button', { name: 'Show the 3 key sets' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide the 3 key sets' })).toHaveAttribute('aria-expanded', 'true');
    const grid = screen.getByRole('table', { name: 'Key grid: every key set offered to the node' });
    const cells = within(grid).getAllByRole('cell');
    expect(cells).toHaveLength(9);
    for (const c of cells) expect(c).toHaveAccessibleName();
    expect(within(grid).getByLabelText('Node answer for Worker key alone on custody v3: refused as expected')).toBeInTheDocument();
    expect(within(grid).getByLabelText('Escrow: custody v1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Run the key grid: 3 key sets, one at a time' }));
    expect(runMany).toHaveBeenCalledWith(['v3-worker', 'v2-single-agent', 'pair-agent-worker']);
  });

  it('on the page, clicking a row runs that attack (no wallet) and the answer code decides the colour', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^\/api/, '');
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
      if (path === '/demo/attacks') return json({ cases: CASES, evidence: null, note: 'test' });
      if (path === '/demo/attacks/live') return json({ liveCases: 13, run: 0, passed: 0, movedFunds: 0, oldestAt: null, newestAt: null, lastFullRunAt: null, byMechanism: { network: { cases: 3, run: 0, passed: 0, movedFunds: 0 }, local: { cases: 10, run: 0, passed: 0, movedFunds: 0 } } });
      const m = path.match(/^\/demo\/attack\/(.+)$/);
      if (m && init?.method === 'POST') return json({ ...result(m[1]!, m[1] === 'case-duplicate-photo' ? 'duplicate_photo' : 'something_else').result });
      return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Attack /></MemoryRouter></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name: 'Run attack 7: The same photo is submitted for a second task' }));
    await waitFor(() => expect(screen.getByTestId('hire-row-duplicate-photo')).toHaveAttribute('data-state', 'pass'));
    await userEvent.click(screen.getByRole('button', { name: 'Run attack 13: An arbiter refund without the hirer\'s signed rejection' }));
    await waitFor(() => expect(screen.getByTestId('hire-row-dispute-refund-unsigned')).toHaveAttribute('data-state', 'fail'));
    expect(screen.getByTestId('hire-score')).toHaveTextContent('1 of 2 refused as expected');
  });
});
