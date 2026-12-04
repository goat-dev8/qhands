import { useState } from 'react';
import type { AttackCase, AttackResult } from '../lib/types';
import { Btn, Card, Mono, Tag, TxLink } from './ui';
import { plain } from '../lib/api';

export type RunState = { status: 'idle' } | { status: 'running' } | { status: 'done'; result: AttackResult } | { status: 'error'; message: string };

/** Pure view: the parent owns the run function so tests and the page share it. */
export function AttackList({ cases, run, states }: { cases: AttackCase[]; run: (id: string) => void; states: Record<string, RunState> }) {
  const groups = cases.reduce<Record<string, AttackCase[]>>((a, c) => { (a[c.group] ??= []).push(c); return a; }, {});
  return (
    <div className="space-y-6">
      {Object.entries(groups).map(([g, list]) => (
        <section key={g} aria-label={g}>
          <h3 className="mb-2 font-display text-lg font-bold">{g}</h3>
          <ul className="space-y-2">
            {list.map(c => <AttackRow key={c.id} c={c} state={states[c.id] ?? { status: 'idle' }} run={() => run(c.id)} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function AttackRow({ c, state, run }: { c: AttackCase; state: RunState; run: () => void }) {
  const [open, setOpen] = useState(false);
  const live = c.kind === 'live check';
  return (
    <li><Card className="!p-3 sm:!p-4" >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.title}</span><Tag kind={live ? 'live' : 'recorded'} title={live ? 'Runs now against the node or the API code. Moves no funds.' : 'A real transaction recorded earlier. Not re-run here.'}>{live ? 'live check' : 'recorded tx'}</Tag></div>
          <p className="text-sm text-muted">Expected: {c.expect}</p>
        </div>
        {state.status === 'done' && <Tag kind={state.result.pass ? 'pass' : 'fail'}>{state.result.pass ? 'as expected' : 'UNEXPECTED'}</Tag>}
        <Btn tone="quiet" onClick={run} busy={state.status === 'running'}>{live ? (state.status === 'done' ? 'Run again' : 'Run check') : state.status === 'done' ? 'Reload evidence' : 'Show evidence'}</Btn>
      </div>
      {state.status === 'error' && <p role="alert" className="mt-2 text-sm text-bad-text">{state.message}</p>}
      {state.status === 'done' && (
        <div className="mt-3 space-y-2 border-t border-line pt-3 text-sm" data-testid={`result-${c.id}`}>
          <p><span className="font-semibold">Verdict: </span><Mono>{state.result.verdictText}</Mono></p>
          {state.result.checks && (
            <button className="min-h-11 text-left text-sm font-semibold underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'} {state.result.checks.length} sub-checks</button>
          )}
          {open && <ul className="space-y-1">{state.result.checks?.map(k => <li key={k.label}><Tag kind={k.pass ? 'pass' : 'fail'}>{k.pass ? 'ok' : 'fail'}</Tag> <span className="text-muted">{k.label}:</span> <Mono>{k.verdictText}</Mono></li>)}</ul>}
          <p className="text-xs text-muted">{state.result.simulated ? 'Simulated: ' : ''}{state.result.source}. Funds moved: <strong>{state.result.movedFunds ? 'YES' : 'no'}</strong>. {state.result.ms} ms.</p>
          <p className="text-xs text-muted">Evidence: {state.result.evidence.file ?? 'none'}{state.result.evidence.probe ? `, probe ${state.result.evidence.probe} (${state.result.evidence.status}${state.result.evidence.checks ? ', checks ' + state.result.evidence.checks : ''})` : ''}
            {state.result.evidence.txs.length === 0 && live ? '. Rejections happen before broadcast, so there is no transaction to link.' : ''}</p>
          {state.result.evidence.txs.length > 0 && <p className="flex flex-wrap gap-3 text-xs">{state.result.evidence.txs.map(t => <TxLink key={t.hash} hash={t.hash} label={`${t.label} ${t.hash.slice(0, 10)}…`} />)}</p>}
        </div>
      )}
    </Card></li>
  );
}
export const errState = (e: unknown): RunState => ({ status: 'error', message: plain(e) });
