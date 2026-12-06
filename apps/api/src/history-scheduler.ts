import type { Hands } from './service.js';

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Closes (SLH-DSA signs and anchors) every UTC day that is over and has Q-Seals but no root yet, oldest first.
 * Why this exists: closing was a manual, arbiter-only POST, so no day was ever closed on the hosted API and its history stayed empty.
 * Today is never closed (a closed root is immutable and later seals would be left out). It stops at the first failure
 * because a day links to the previous anchored day; the next run continues from there.
 */
export async function closeDueDays(h: Hands, now: Date = new Date()): Promise<{ closed: string[]; failed?: { date: string; error: string } }> {
  const today = utcDay(now); const have = new Set(h.book.listDayRoots().map(r => r.date)); const closed: string[] = [];
  for (const date of h.book.sealDays().filter(d => d < today && !have.has(d)).sort()) {
    try { await h.closeDay(date); closed.push(date); } catch (e) { return { closed, failed: { date, error: (e as Error).message } }; }
  }
  // a root that was built but whose anchor failed earlier is retried here
  for (const r of h.book.listDayRoots()) if (!r.anchorTx) { try { await h.anchorDay(r.date); closed.push(r.date); } catch (e) { return { closed, failed: { date: r.date, error: (e as Error).message } }; } }
  return { closed };
}

/** Runs closeDueDays at start (after a short delay) and then on an interval; `onChange` is called after any day was closed so state can be flushed to Postgres. */
export function startHistoryScheduler(h: Hands, o: { intervalMs?: number; firstMs?: number; onChange?: () => void; log?: (m: string) => void } = {}) {
  const log = o.log ?? console.log; let running = false;
  const run = async () => {
    if (running) return; running = true;
    try { const r = await closeDueDays(h); if (r.closed.length) { log('history: closed ' + r.closed.join(', ')); o.onChange?.(); } if (r.failed) log(`history: ${r.failed.date} not closed yet (${r.failed.error})`); }
    catch (e) { log('history scheduler error: ' + (e as Error).message); }
    finally { running = false; }
  };
  const first = setTimeout(() => void run(), o.firstMs ?? 60_000); const every = setInterval(() => void run(), o.intervalMs ?? 30 * 60_000);
  first.unref?.(); every.unref?.();
  return { run, stop: () => { clearTimeout(first); clearInterval(every); } };
}
