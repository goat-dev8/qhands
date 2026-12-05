import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WhoBehindSheet } from '../src/components/WhoBehindSheet';
import { TaskState, nextAction } from '../src/components/TaskState';
import { AttackList, type RunState } from '../src/components/AttackList';
import { Capture } from '../src/components/Capture';
import type { AttackCase, AttackResult, Who } from '../src/lib/types';

const who: Who = { taskId: 'T-1', agentToken: '7002', ownerAccount: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE', badge: { state: 'valid', reason: 'registered, active' }, cardHashMatch: true, registeredAt: '2026-11-25T10:00:00Z', registryAgeDays: 8, controls: { identityOwner: { account: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE' }, signer: { account: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ' }, paymentWallet: { account: '4oxgZoYZcjBmqJ5HBcUeZXE8A53zrNqRropQvbux5485RQWRRo', separateFromOwner: true } } };

describe("who's behind sheet", () => {
  it('shows token, owner, badge, card hash, age, our-book counts, explorer link, LIVE tag and an honest "not yet" PQ row', () => {
    render(<WhoBehindSheet who={who} onClose={() => {}} />);
    const d = screen.getByRole('dialog', { name: /who's behind this agent/i });
    expect(within(d).getByText('Agent #7002')).toBeInTheDocument();
    expect(within(d).getByText(/Badge valid/)).toBeInTheDocument();
    expect(within(d).getByText(/matches/)).toBeInTheDocument();
    expect(within(d).getByText('8')).toBeInTheDocument();
    // R16: identity facts only, never a count of past tasks, paid or refunded
    expect(d.textContent).not.toMatch(/paid|refunded|tasks total|Our book/i);
    expect(within(d).getByText('Identity (owner)')).toBeInTheDocument(); expect(within(d).getByText('Signing key')).toBeInTheDocument();
    expect(within(d).getByText('Payment wallet')).toBeInTheDocument(); expect(within(d).getByText('separate from owner')).toBeInTheDocument();
    expect(within(d).getByText('LIVE', { exact: false })).toBeInTheDocument();
    expect(within(d).getByText(/PQ-signed by agent: not yet/)).toBeInTheDocument();
    const owner = within(d).getByRole('link', { name: /identity .owner. account/ }); expect(owner.getAttribute('href')).toContain('ccdexplorer.io/testnet/account/4Lne5Xob');
  });
  it('shows PQ-signed when the API provides it, and a danger state for an invalid badge', () => {
    const { rerender } = render(<WhoBehindSheet who={{ ...who, pq_signed: true, ml_dsa_key_hash: 'ab'.repeat(32) }} onClose={() => {}} />);
    expect(screen.getByText('PQ-signed by agent')).toBeInTheDocument();
    rerender(<WhoBehindSheet who={{ ...who, badge: { state: 'invalid', reason: 'card hash differs' }, cardHashMatch: false }} onClose={() => {}} />);
    expect(screen.getByText(/Badge invalid/)).toBeInTheDocument(); expect(screen.getByText(/does NOT match/)).toBeInTheDocument();
  });
  it('shows a skeleton while loading, an error plainly, and closes on Escape', async () => {
    const close = vi.fn(); render(<WhoBehindSheet loading error="Registry unreachable" onClose={close} />);
    expect(screen.getByLabelText('Loading')).toBeInTheDocument(); expect(screen.getByRole('alert')).toHaveTextContent('Registry unreachable');
    await userEvent.keyboard('{Escape}'); expect(close).toHaveBeenCalled();
  });
});

describe('task state UI', () => {
  const tx = { deploy: null, fund: { hash: 'f'.repeat(64), explorer: '' }, release: null, refund: null, anchor: null };
  it('marks stages done in order and links the funding tx once the wage is locked', () => {
    render(<TaskState task={{ status: 'escrow_funded', txs: tx }} />);
    const items = screen.getAllByRole('listitem'); expect(items.map(i => i.getAttribute('data-state'))).toEqual(['done', 'done', 'next', 'later', 'later']);
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://ccdexplorer.io/testnet/transaction/' + 'f'.repeat(64));
    expect(screen.getByTestId('next-text')).toHaveTextContent(/Wage is locked/);
  });
  it('has exactly one next action per status and a plain reason when there is none', () => {
    expect(nextAction('posted').kind).toBe('accept'); expect(nextAction('released').kind).toBe('done'); expect(nextAction('disputed').kind).toBe('stop'); expect(nextAction('proof_submitted').kind).toBe('wait');
  });
});

const cases: AttackCase[] = [
  { id: 'single-agent', group: 'One key alone', title: 'Agent key alone', expect: 'Rejected by the node', kind: 'live check', mechanism: 'network' },
  { id: 'three-keys-one-verifier', group: 'Honest design finding', title: 'Agent + worker + ONE verifier key', expect: 'Accepted at protocol level', kind: 'recorded tx', mechanism: 'recorded' },
];
const result: AttackResult = { case: 'single-agent', title: 'x', kind: 'live check', pass: true, verdict: 'rejected by node', verdictText: 'node_rejected INVALID_ARGUMENT: Verification failed', dryRun: true, mechanism: 'network', at: '2026-12-05T10:00:00Z', movedFunds: false, ms: 80, source: 'node dry-run', checks: [{ label: 'honest header', verdictText: 'Verification failed', pass: true }], evidence: { file: 'evidence/x.json', probe: 'E2', status: 'pass', checks: '8/8', txs: [] } };
describe('attack list', () => {
  it('groups cases, tags live vs recorded, runs a case and shows the exact verdict, funds-moved flag and evidence', async () => {
    const run = vi.fn(); const { rerender } = render(<AttackList cases={cases} run={run} states={{}} />);
    expect(screen.getByText('One key alone')).toBeInTheDocument(); expect(screen.getByText('network check')).toBeInTheDocument(); expect(screen.getByText('recorded tx')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Run check' })[0]); expect(run).toHaveBeenCalledWith('single-agent');
    const states: Record<string, RunState> = { 'single-agent': { status: 'done', result } };
    rerender(<AttackList cases={cases} run={run} states={states} />);
    const r = screen.getByTestId('result-single-agent');
    expect(r).toHaveTextContent('node_rejected INVALID_ARGUMENT: Verification failed'); expect(r).toHaveTextContent(/Funds moved: no/); expect(r).toHaveTextContent(/probe E2/); expect(r).toHaveTextContent(/no transaction to link/);
    expect(r).toHaveTextContent(/Dry run, no funds can move/); expect(r).toHaveTextContent('Checked 5 Dec 10:00 UTC');
    expect(screen.getByTestId('checked-at-single-agent')).toHaveTextContent('checked 5 Dec 10:00 UTC');
    expect(screen.getByText('as expected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run again' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Details' }).length).toBeGreaterThan(0);
  });
  it('flags an unexpected result loudly', () => {
    render(<AttackList cases={cases} run={() => {}} states={{ 'single-agent': { status: 'done', result: { ...result, pass: false, movedFunds: true } } }} />);
    expect(screen.getByText('UNEXPECTED')).toBeInTheDocument(); expect(screen.getByTestId('result-single-agent')).toHaveTextContent(/Funds moved: YES/);
  });
});

describe('worker capture', () => {
  it('has no file input: the proof is a live camera frame only', () => {
    const { container } = render(<MemoryRouter><Capture taskId="T-1" nonceWord="amber-falcon-4821" place={{ lat: 1, lon: 1 }} radiusM={300} onCaptured={() => {}} /></MemoryRouter>);
    expect(container.querySelector('input[type=file]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Start the camera' })).toBeEnabled();
    expect(screen.getByText(/Nothing can be uploaded from your gallery/)).toBeInTheDocument();
  });
});
