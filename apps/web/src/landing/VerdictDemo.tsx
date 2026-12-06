import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useVerdict, useImpostorLive, type VerdictT } from '../lib/funnel';
import { useHeroTask } from '../design/live';
import { Sk } from '../components/ui';

type Chip = 'agent' | 'impostor' | 'task';
interface Shown { word: 'PAY' | 'HOLD' | 'BLOCK'; lines: { ok: boolean | null; text: string }[]; to: string; source: string }
const TONE = { PAY: 'text-ok-text', HOLD: 'text-amber-text', BLOCK: 'text-bad-text' } as const;
const order = (s: string) => (s === 'fail' ? 0 : s === 'warn' || s === 'not_checked' ? 1 : 2);
const fromVerdict = (v: VerdictT, to: string): Shown => ({
  word: v.verdict, to, source: 'Official badge check, registry and policy contract, read now',
  lines: [...v.checks].filter(c => c.status !== 'not_applicable').sort((a, b) => order(a.status) - order(b.status)).slice(0, 3).map(c => ({ ok: c.status === 'pass' ? true : c.status === 'fail' ? false : null, text: `${c.title.replace(/ \(.*\)$/, '')}: ${c.status === 'pass' ? 'passed' : c.status === 'fail' ? 'failed' : 'not checked'}` })),
});

/** "Ask before you pay": a free verdict as one large word and three reasons. Every chip reads the real API. */
export function VerdictDemo() {
  const [chip, setChip] = useState<Chip>('agent');
  const hero = useHeroTask(); const taskId = hero.data?.task.id;
  const va = useVerdict(chip === 'agent' ? { agent: '1716' } : null);
  const vt = useVerdict(chip === 'task' && taskId ? { task: taskId } : null);
  const imp = useImpostorLive(chip === 'impostor');
  const cur = chip === 'agent' ? va : chip === 'task' ? vt : null;
  let shown: Shown | null = null;
  if (chip === 'agent' && va.data) shown = fromVerdict(va.data, '/verdict?agent=1716');
  if (chip === 'task' && vt.data && taskId) shown = fromVerdict(vt.data, `/verdict?task=${taskId}`);
  if (chip === 'impostor' && imp.data) {
    const d = imp.data; const r = d.lookAlike.record;
    shown = { word: d.lookAlike.refused ? 'BLOCK' : 'PAY', to: '/impostor', source: 'Contract answer from a dry run, nothing moved', lines: [
      { ok: !d.lookAlike.refused, text: `Contract answer: ${d.lookAlike.contractAnswer}` },
      { ok: r ? r.residence === d.country : false, text: r ? `Record says residence ${r.residence}; the task needs ${d.country}` : 'No worker record on the contract' },
      { ok: d.honest.recordFitsTask, text: 'The real worker with the same name fits the task' },
    ] };
  }
  const loading = chip === 'impostor' ? imp.isLoading : chip === 'task' && !taskId ? true : !!cur?.isLoading;
  const failed = chip === 'impostor' ? imp.isError : !!cur?.isError;
  const chips: [Chip, string][] = [['agent', 'Agent 1716'], ['impostor', 'The look-alike worker'], ['task', 'A released task']];
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-12">
      <div>
        <ul className="flex flex-wrap gap-2" aria-label="What to check">
          {chips.map(([k, l]) => <li key={k}><button type="button" aria-pressed={chip === k} onClick={() => setChip(k)} className={`min-h-11 rounded-full border px-4 text-[15px] font-semibold transition-colors ${chip === k ? 'border-signal bg-raise text-ink' : 'border-line text-muted hover:border-control hover:text-ink'}`}>{l}</button></li>)}
        </ul>
        <p className="mt-4 max-w-[34ch] text-[17px] text-muted">One word before any money moves. A check that cannot run is never a pass.</p>
      </div>
      <div className="rounded-3xl border border-line bg-card p-5 sm:p-7" data-testid="verdict-demo" aria-live="polite">
        {loading && <><Sk className="h-16 w-40" /><Sk className="mt-4 h-5 w-full" /><Sk className="mt-2 h-5 w-5/6" /></>}
        {failed && !shown && <p className="text-bad-text" role="alert">The API did not answer. Nothing was decided: hold the payment.</p>}
        {shown && (
          <div>
            <p className={`display text-[64px] sm:text-[88px] ${TONE[shown.word]}`} data-testid="verdict-demo-word"><span className="sr-only-x">Verdict </span>{shown.word}</p>
            <ul className="mt-4 space-y-2.5">{shown.lines.map(l => <li key={l.text} className="flex items-start gap-3 text-[16px]"><span aria-hidden className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[13px] font-bold ${l.ok ? 'bg-ok text-paper' : l.ok === false ? 'bg-bad text-paper' : 'bg-raise text-ink'}`}>{l.ok ? '✓' : l.ok === false ? '✕' : '?'}</span><span>{l.text}</span></li>)}</ul>
            <p className="mt-5 flex flex-wrap items-center justify-between gap-2 text-[14.5px] text-muted"><span>{shown.source}</span><Link to={shown.to} className="font-semibold text-ink underline decoration-signal underline-offset-4">Open the full verdict →</Link></p>
          </div>
        )}
      </div>
    </div>
  );
}
