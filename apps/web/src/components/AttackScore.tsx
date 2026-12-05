import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../lib/api';

export const AttackLiveSchema = z.object({ liveCases: z.number(), run: z.number(), passed: z.number(), movedFunds: z.number(), oldestAt: z.string().nullable(), newestAt: z.string().nullable() });
export type AttackLive = z.infer<typeof AttackLiveSchema>;

export const utcShort = (iso: string) => { const d = new Date(iso); return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`; };

export function useAttackLive() {
  return useQuery({ queryKey: ['attacks-live'], retry: 1, refetchInterval: 60_000, queryFn: () => api('/demo/attacks/live', AttackLiveSchema) });
}

/** One line: the newest live results anyone ran on /attack. With no live result yet (or the API asleep) it shows no score, only the invitation. */
export function attackLine(l: AttackLive | undefined): { score: string; text: string; live: boolean } {
  if (l && l.run > 0 && l.newestAt) {
    const all = l.run === l.liveCases;
    return { score: `${l.passed}/${all ? l.liveCases : l.run}`, text: `${all ? 'attacks refused live' : 'live checks refused so far'}, wage moved ${l.movedFunds} times · newest ${utcShort(l.newestAt)}`, live: true };
  }
  return { score: l ? String(l.liveCases) : '', text: 'attack checks against the live node, none run yet', live: false };
}

export function AttackScoreLink({ cta, className = '' }: { cta: string; className?: string }) {
  const q = useAttackLive();
  const l = attackLine(q.data);
  return (
    <Link to="/attack" data-testid="attack-score-link" className={`inline-flex items-center gap-2 rounded-full border border-line bg-card px-3.5 py-1.5 text-[14.5px] font-semibold text-ink hover:border-signal ${className}`}>
      <span aria-hidden className={`size-2 rounded-full ${l.live ? 'bg-signal' : 'bg-muted'}`} />
      <span className="num">{l.score}</span> {l.text} <span className="text-muted">· {cta} →</span>
    </Link>
  );
}
