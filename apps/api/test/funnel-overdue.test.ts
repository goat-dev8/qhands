import { describe, it, expect } from 'vitest';
import { decisionOverdue, type OverdueCandidate } from '../src/funnel/watcher.js';

const VERIFIER = '4nD7cQF9aRamCYq3UuwFQEwqZjuoZTNHa1mT3LJcdGSz3uR3rA';
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const base: OverdueCandidate = { id: 'T-overdue', status: 'proof_submitted', deadline: '2026-12-08T10:00:00.000Z', proofSubmittedAt: '2026-12-08T09:30:00.000Z', policyTaskId: '41' };

describe('silence watcher: decision overdue', () => {
  it('names the responsible verifier account and the silence duration (h, min) for a proof with no decision after deadline + 24 h', () => {
    const rows = decisionOverdue([base], { nowMs: NOW, verifierAccount: VERIFIER });
    expect(rows).toEqual([{
      kind: 'decision overdue', taskId: 'T-overdue', policyTaskId: '41', status: 'proof_submitted', responsibleVerifier: VERIFIER,
      proofSubmittedAt: '2026-12-08T09:30:00.000Z', overdueSince: '2026-12-09T10:00:00.000Z',
      silence: { ms: 50.5 * 3600_000, hours: 50, minutes: 30, text: '50 h 30 min' },
      overdueBy: { ms: 26 * 3600_000, hours: 26, minutes: 0, text: '26 h 0 min' },
    }]);
  });
  it('a dispute that waits for a decision is overdue too; decided, unsubmitted and not-yet-due tasks are not', () => {
    const tasks: OverdueCandidate[] = [
      { ...base, id: 'T-disputed', status: 'disputed' },
      { ...base, id: 'T-released', status: 'released' },
      { ...base, id: 'T-refunded', status: 'refunded' },
      { ...base, id: 'T-noproof', status: 'escrow_funded', proofSubmittedAt: null },
      { ...base, id: 'T-in-grace', deadline: '2026-12-09T13:00:00.000Z' }, // due 2026-12-10T13:00, one hour from now
    ];
    expect(decisionOverdue(tasks, { nowMs: NOW, verifierAccount: VERIFIER }).map(r => r.taskId)).toEqual(['T-disputed']);
  });
  it('exactly at deadline + 24 h it is not yet overdue; one minute later it is', () => {
    const due = Date.parse(base.deadline) + 24 * 3600_000;
    expect(decisionOverdue([base], { nowMs: due, verifierAccount: VERIFIER })).toEqual([]);
    expect(decisionOverdue([base], { nowMs: due + 60_000, verifierAccount: VERIFIER })[0]!.overdueBy.text).toBe('0 h 1 min');
  });
  it('sorts the longest silence first', () => {
    const rows = decisionOverdue([{ ...base, id: 'T-short', proofSubmittedAt: '2026-12-08T09:59:00.000Z' }, { ...base, id: 'T-long', proofSubmittedAt: '2026-12-08T01:00:00.000Z' }], { nowMs: NOW, verifierAccount: VERIFIER });
    expect(rows.map(r => r.taskId)).toEqual(['T-long', 'T-short']);
  });
});
