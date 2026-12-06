/** The two journeys, in the same words on the landing, in the app and on the judge path. */
export const HIRE_STEPS = ['Ask', 'Lock the wage', 'Accepted', 'Photo sealed', 'Four keys release'] as const;
export const WORK_STEPS = ['Connect wallet', 'Prove 18+ and country', 'Pick a task', 'Accept', 'Take the photo', 'Get paid'] as const;
export interface StepState { key: string; label: string; state: 'done' | 'now' | 'next' }

/** done / now / next from the index of the current step (labels.length = everything done). */
export function deriveSteps(labels: readonly string[], current: number): StepState[] {
  return labels.map((label, i) => ({ key: String(i), label, state: i < current ? 'done' : i === current ? 'now' : 'next' }));
}

/** Hire journey position from the live demo job's real steps (hire, who, accept, escrow, locked, proof, verify, approve, release, anchor, replay). */
export function hireCurrentFromJob(steps: { key: string; status: string }[] | undefined): number {
  if (!steps || steps.length === 0) return 0;
  const done = new Set(steps.filter(s => s.status === 'done').map(s => s.key));
  const ask = done.has('hire') && done.has('who'), lock = done.has('escrow') && done.has('locked'), acc = done.has('accept'), seal = done.has('proof'), rel = done.has('release');
  const flags = [ask, lock, acc, seal, rel];
  const i = flags.findIndex(f => !f);
  return i === -1 ? flags.length : i;
}
/** Hire journey position from a task's status. */
export function hireCurrentFromStatus(status: string | null | undefined): number {
  switch (status) {
    case 'posted': return 1;
    case 'accepted': return 1;
    case 'escrow_funded': return 3;
    case 'proof_submitted': case 'approved': return 4;
    case 'released': return 5;
    case 'refunded': return 5;
    default: return 0;
  }
}
/** Work journey position from real state only: wallet, verification and the worker's newest task. */
export function workCurrent(s: { connected: boolean; verified: boolean; taskStatus?: string | null }): number {
  if (!s.connected) return 0;
  if (!s.verified) return 1;
  switch (s.taskStatus) {
    case 'posted': return 3;
    case 'accepted': case 'escrow_funded': return 4;
    case 'proof_submitted': case 'approved': return 5;
    case 'released': return 6;
    default: return 2;
  }
}
/** The one next action label for a journey position. */
export function nextLabel(labels: readonly string[], current: number): string { return current >= labels.length ? 'Done' : labels[current]; }
