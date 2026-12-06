import { useState } from 'react';
import type { AttackCase, AttackResult } from '../lib/types';
import { Btn, Mono, Tag, TxLink } from './ui';
import { plain } from '../lib/api';
import { plainCopy } from '../lib/copy';
import { utcShort } from './AttackScore';

export type RunState = { status: 'idle' } | { status: 'running' } | { status: 'done'; result: AttackResult } | { status: 'error'; message: string };

const MECH_LABEL = { network: 'network check', local: 'local check', recorded: 'recorded tx' } as const;
const MECH_TITLE = {
  network: 'Offers a signed transaction to the Concordium node, which refuses it before broadcast. Moves no funds.',
  local: 'Runs API code on a synthetic input, or reads the registry. Builds and sends no transaction. Moves no funds.',
  recorded: 'A real transaction from an earlier run. Linked, not re-run here.',
} as const;

/** Pure view: the parent owns the run function so tests and the page share it. Groups sit side by side; each check is one line, details are behind an expander. */
export function AttackList({ cases, run, states }: { cases: AttackCase[]; run: (id: string) => void; states: Record<string, RunState> }) {
  const groups = cases.reduce<Record<string, AttackCase[]>>((a, c) => { (a[c.group] ??= []).push(c); return a; }, {});
  return (
    <div className="grid gap-x-8 gap-y-7 xl:grid-cols-2">
      {Object.entries(groups).map(([g, list]) => (
        <section key={g} aria-label={plainCopy(g)} className="min-w-0">
          <h3 className="headline mb-2 border-b border-line pb-2 text-[22px]">{plainCopy(g)}</h3>
          <ul className="divide-y divide-line">
            {list.map(c => <AttackRow key={c.id} c={c} state={states[c.id] ?? { status: 'idle' }} run={() => run(c.id)} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Not a verdict on the wage: the check did not get an answer (the node did not answer, or our own code failed). */
const notCheckedVerdict = (v: string) => v === 'unavailable' || v === 'error' || v === 'local_error';

function AttackRow({ c, state, run }: { c: AttackCase; state: RunState; run: () => void }) {
  const [open, setOpen] = useState(false);
  const live = c.kind === 'live check';
  const done = state.status === 'done' ? state.result : null;
  const unchecked = !!done && notCheckedVerdict(done.verdict);
  return (
    <li className="py-2.5" data-testid={`row-${c.id}`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-48 text-[15px] font-semibold leading-snug">{plainCopy(c.title)}</span>
        <Tag kind={c.mechanism === 'network' ? 'live' : c.mechanism === 'local' ? 'neutral' : 'recorded'} title={MECH_TITLE[c.mechanism]}>{MECH_LABEL[c.mechanism]}</Tag>
        {done && <Tag kind={unchecked ? 'neutral' : done.pass ? 'pass' : 'fail'} title={unchecked ? done.verdictText : undefined}>{unchecked ? 'not checked' : done.pass ? 'as expected' : 'UNEXPECTED'}</Tag>}
        {done && <span className="text-[13px] text-muted" data-testid={`checked-at-${c.id}`}>checked {utcShort(done.at)}</span>}
        <Btn tone="quiet" className="!min-h-10 !px-4 !text-[14.5px]" onClick={run} busy={state.status === 'running'}>{live ? (done ? 'Run again' : 'Run check') : done ? 'Reload evidence' : 'Show evidence'}</Btn>
        <button type="button" className="min-h-10 px-1.5 text-[14px] font-semibold text-muted underline hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Details'}</button>
      </div>
      {state.status === 'error' && <p role="alert" className="mt-1.5 text-sm text-bad-text">{state.message}</p>}
      {open && !done && <p className="mt-1.5 text-sm text-muted">Expected: {plainCopy(c.expect)}</p>}
      {done && (
        <div className={`mt-2 space-y-2 border-l-2 border-line pl-3 text-sm ${open ? '' : 'hidden'}`} data-testid={`result-${c.id}`}>
          <p className="text-muted">Expected: {plainCopy(c.expect)}</p>
          <p><span className="font-semibold">Verdict: </span><Mono>{done.verdictText}</Mono></p>
          {done.checks && <SubChecks checks={done.checks} />}
          <p className="text-[13px] text-muted">{done.dryRun ? 'Dry run, no funds can move. ' : ''}{plainCopy(done.source)}. Funds moved: <strong>{done.movedFunds ? 'YES' : 'no'}</strong>. Checked {utcShort(done.at)} ({done.ms} ms).</p>
          <p className="text-[13px] text-muted">Evidence: {done.evidence.file ?? 'none'}{done.evidence.probe ? `, probe ${done.evidence.probe} (${done.evidence.status}${done.evidence.checks ? ', checks ' + done.evidence.checks : ''})` : ''}
            {done.evidence.txs.length === 0 && live ? (done.mechanism === 'network' ? '. Rejected before broadcast, so there is no transaction to link.' : '. No transaction is built, so there is nothing to link.') : ''}</p>
          {done.evidence.txs.length > 0 && <p className="flex flex-wrap gap-3 text-[13px]">{done.evidence.txs.map(t => <TxLink key={t.hash} hash={t.hash} label={`${t.label} ${t.hash.slice(0, 10)}…`} />)}</p>}
        </div>
      )}
    </li>
  );
}

function SubChecks({ checks }: { checks: NonNullable<AttackResult['checks']> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="min-h-11 text-left text-sm font-semibold underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'} {checks.length} sub-checks</button>
      {open && <ul className="space-y-1">{checks.map(k => <li key={k.label}><Tag kind={k.pass ? 'pass' : 'fail'}>{k.pass ? 'ok' : 'fail'}</Tag> <span className="text-muted">{plainCopy(k.label)}:</span> <Mono>{k.verdictText}</Mono></li>)}</ul>}
    </>
  );
}
export const errState = (e: unknown): RunState => ({ status: 'error', message: plain(e) });
