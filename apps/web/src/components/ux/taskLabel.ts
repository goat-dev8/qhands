/** Statuses after which a task is over: nothing more can happen to its wage. */
export const CLOSED = ['released', 'refunded', 'cancelled', 'rejected', 'expired'] as const;

/**
 * The status a person reads for a task. A task with no funding transaction is never shown as "accepted" (no wage is locked):
 * past its deadline it is "stale, never funded", before it "accepted, wage not locked yet".
 */
export function taskLabel(t: { status: string; displayStatus?: string; deadline: string; txs: { fund?: { hash: string } | null } }, nowMs = Date.now()): string {
  const funded = !!t.txs?.fund;
  if (!funded && !(CLOSED as readonly string[]).includes(t.status)) {
    const past = Date.parse(t.deadline) < nowMs;
    if (past) return 'stale, never funded';
    if (t.status === 'accepted') return 'accepted, wage not locked yet';
  }
  return t.displayStatus ?? t.status;
}

/** A task question as a page title: parenthesised internal notes removed, at most 80 characters, cut at a word. */
export function publicTitle(q: string, max = 80): string {
  const s = q.replace(/\s*\([^)]*\)/g, '').replace(/\s+([:.,;!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1); const at = cut.lastIndexOf(' ');
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/, '') + '…';
}
