import type { Task } from './types';

/** Honest status wording: a task that is past its deadline and not finished never looks active. */
const ACTIVE = ['posted', 'accepted', 'escrow_funded', 'proof_submitted'];
export const STUCK_LABELS: Record<string, string> = {
  'T-a67d23b7e6': 'Refund decision recorded on the contract (attest_refund 14711f0f4c04f9bc48a932dd735137f9615edecc8196912ce767ba035327ab53). The hirer key of this team test task was on a driver machine that stopped, so the refund transfer was not signed; 1 EUDemo test token remains in this custody v1 escrow. Past deadline, not active.',
};
export function honestStatus(t: Pick<Task, 'id' | 'status' | 'deadline' | 'displayStatus'>, now = Date.now()): string {
  if (STUCK_LABELS[t.id]) return 'refund decided, not paid out (past deadline)';
  if (t.displayStatus) return t.displayStatus;
  if (ACTIVE.includes(t.status) && Date.parse(t.deadline) < now) return `expired, not released (${t.status.replace('_', ' ')})`;
  return t.status.replace('_', ' ');
}
