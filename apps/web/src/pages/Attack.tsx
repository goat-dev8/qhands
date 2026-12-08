import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAttackLive, storedLabel } from '../components/AttackScore';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { AttackCaseSchema, AttackResultSchema } from '../lib/types';
import { AttackList, errState, type RunState } from '../components/AttackList';
import { KeyGrid } from '../components/KeyGrid';
import { Btn, ErrorBox, Flap, PageHead, Sk, Source, StatRow, Tag } from '../components/ui';
import { KeyPanel } from '../design/KeyPanel';
import { Fold, ThreeFacts, RealVsTest } from '../design/blocks';
import { Reveal } from '../design/motion';
import { RevokePanel } from '../components/RevokePanel';
import { NOT_CHECKED_VERDICTS, runOneAtATime } from '../lib/attackRun';
import type { AttackResult } from '../lib/types';

/** The case list with the hire-table row each case backs and the key grid flag (both optional: older API builds do not send them). */
const HireMetaSchema = z.object({ n: z.number(), id: z.string(), attack: z.string(), expectCode: z.string(), source: z.string(), badgeCheck: z.enum(['lets it through', 'refuses']), badgeWhy: z.string() });
export const CaseWithHireSchema = AttackCaseSchema.extend({ hire: HireMetaSchema.optional(), keyGrid: z.boolean().optional() });
export type CaseWithHire = z.infer<typeof CaseWithHireSchema>;
/** A result with the refusal code the check observed. */
export const ResultWithCodeSchema = AttackResultSchema.extend({ code: z.string().optional() });
type Result = AttackResult & { code?: string };
export const KEY_GRID_LABEL = "key grid: refused by the node (Concordium's rule, not ours)";

type RowState = 'idle' | 'running' | 'pass' | 'fail' | 'not-checked';
/** Green only when the run answered with exactly the expected code; any other answer (or a pass with another code) is red. */
export function hireRowState(expectCode: string, st: RunState | undefined): RowState {
  if (!st || st.status === 'idle') return 'idle';
  if (st.status === 'running') return 'running';
  if (st.status === 'error') return 'not-checked';
  const r = st.result as Result;
  if ((NOT_CHECKED_VERDICTS as readonly string[]).includes(r.verdict) || r.verdict === 'node_unavailable') return 'not-checked';
  return r.pass && r.code === expectCode ? 'pass' : 'fail';
}
const STATE_TEXT: Record<RowState, string> = { idle: 'not run yet', running: 'running…', pass: 'refused as expected', fail: 'did not answer as expected', 'not-checked': 'not checked (no answer); not a pass' };
const rowTone = (s: RowState) => (s === 'fail' ? 'bg-bad-tint text-bad-text' : '');

/** The 13 attacks on one hire, each with the refusal QHands must give, and what the official badge check alone would do. */
export function HireTable({ cases, states, run, runMany }: { cases: CaseWithHire[]; states: Record<string, RunState>; run: (id: string) => void | Promise<void>; runMany: (ids: string[]) => void | Promise<void> }) {
  const rows = cases.filter(c => c.hire).sort((a, b) => a.hire!.n - b.hire!.n);
  const grid = cases.filter(c => c.keyGrid);
  const [open, setOpen] = useState(false);
  const gridStates = grid.map(c => hireRowState('rejected_by_node', states[c.id]));
  const gridState: RowState = gridStates.some(s => s === 'running') ? 'running' : gridStates.some(s => s === 'fail') ? 'fail' : gridStates.length > 0 && gridStates.every(s => s === 'pass') ? 'pass' : gridStates.some(s => s === 'not-checked') ? 'not-checked' : 'idle';
  const gridDone = gridStates.filter(s => s === 'pass').length;
  const rowStates = rows.map(c => hireRowState(c.hire!.expectCode, states[c.id]));
  const refused = rowStates.filter(s => s === 'pass').length, answered = rowStates.filter(s => s === 'pass' || s === 'fail').length;
  if (!rows.length) return null;
  return (
    <section aria-labelledby="hire-attacks-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="hire-attacks-title" className="headline text-[28px] sm:text-[34px]">{rows.length} attacks on one hire</h2>
          <p className="mt-1 text-[15px] text-muted">No wallet. Click to run. Free: each check is a dry run, a read or a recorded transaction; no funds move.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="num text-[14.5px] text-muted" data-testid="hire-score">{answered ? <><strong className="text-ink">{refused}</strong> of {answered} refused as expected</> : 'not run yet'}</span>
          <Btn tone="quiet" onClick={() => void runMany(rows.map(c => c.id))} aria-label={`Run all ${rows.length} hire attacks`}>Run all {rows.length}</Btn>
        </div>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full min-w-[760px] text-left text-[14.5px]" aria-label={`${rows.length} attacks on one hire`}>
          <thead className="bg-card text-[13px] uppercase tracking-wide text-muted">
            <tr><th scope="col" className="p-3">#</th><th scope="col" className="p-3">Attack</th><th scope="col" className="p-3">QHands refuses with</th><th scope="col" className="p-3">Official badge check alone</th><th scope="col" className="p-3">Run</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((c, i) => {
              const h = c.hire!, st = rowStates[i]!, res = states[c.id]?.status === 'done' ? (states[c.id] as { result: Result }).result : null;
              return (
                <tr key={c.id} data-testid={`hire-row-${h.id}`} data-state={st} aria-label={`Attack ${h.n}: ${h.attack}. ${STATE_TEXT[st]}`} className={rowTone(st)}>
                  <td className="num p-3 align-top">{h.n}</td>
                  <th scope="row" className="p-3 align-top font-normal">{h.attack}{res && st === 'fail' && <span className="mt-1 block text-[13px]" role="status">Answered {res.code ? <span className="hash">{res.code}</span> : 'with no refusal code'}; expected <span className="hash">{h.expectCode}</span>.</span>}</th>
                  <td className="p-3 align-top"><span className="hash">{h.expectCode}</span><span className="mt-1 block text-[13px] text-muted">{h.source}</span></td>
                  <td className="p-3 align-top" aria-label={`Official badge check alone: ${h.badgeCheck === 'refuses' ? 'badge check also refuses' : 'lets it through'}. ${h.badgeWhy}`}><Tag kind={h.badgeCheck === 'refuses' ? 'pass' : 'fail'} title={h.badgeWhy}>{h.badgeCheck === 'refuses' ? 'badge check also refuses' : 'lets it through'}</Tag></td>
                  <td className="p-3 align-top">
                    <Btn tone="quiet" busy={st === 'running'} onClick={() => void run(c.id)} aria-label={`${c.kind === 'recorded tx' ? 'Open the record of' : 'Run'} attack ${h.n}: ${h.attack}`}>{c.kind === 'recorded tx' ? 'Open record' : 'Run'}</Btn>
                    <span className="mt-1 block text-[13px]" data-testid={`hire-state-${h.id}`}>{STATE_TEXT[st]}</span>
                  </td>
                </tr>
              );
            })}
            {grid.length > 0 && (
              <tr data-testid="hire-row-key-grid" data-state={gridState} aria-label={`${KEY_GRID_LABEL}. ${STATE_TEXT[gridState]}`} className={rowTone(gridState)}>
                <td className="p-3 align-top text-muted">·</td>
                <th scope="row" className="p-3 align-top font-normal">
                  {KEY_GRID_LABEL}
                  <button type="button" className="mt-1 block text-[13px] underline decoration-signal underline-offset-4" aria-expanded={open} aria-controls="key-grid-table" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'} the {grid.length} key sets</button>
                </th>
                <td className="p-3 align-top"><span className="hash">rejected_by_node</span><span className="mt-1 block text-[13px] text-muted">node</span></td>
                <td className="p-3 align-top" aria-label="Official badge check alone: lets it through. The badge check does not see the escrow or its keys."><Tag kind="fail" title="The badge check does not see the escrow or its keys.">lets it through</Tag></td>
                <td className="p-3 align-top"><Btn tone="quiet" busy={gridState === 'running'} onClick={() => void runMany(grid.map(c => c.id))} aria-label={`Run the key grid: ${grid.length} key sets, one at a time`}>Run {grid.length}</Btn><span className="mt-1 block text-[13px]" data-testid="hire-state-key-grid">{gridState === 'idle' ? STATE_TEXT.idle : `${gridDone} of ${grid.length} refused`}</span></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {open && grid.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table id="key-grid-table" className="w-full min-w-[560px] text-left text-[14px]" aria-label="Key grid: every key set offered to the node">
            <thead className="bg-card text-[13px] uppercase tracking-wide text-muted"><tr><th scope="col" className="p-2.5">Escrow</th><th scope="col" className="p-2.5">Keys that signed</th><th scope="col" className="p-2.5">Node answer</th></tr></thead>
            <tbody className="divide-y divide-line">
              {grid.map((c, i) => {
                const st = gridStates[i]!, escrow = c.group.replace(/^.*\((custody v\d)[^)]*\).*$/, '$1');
                return (
                  <tr key={c.id} data-testid={`key-grid-${c.id}`} data-state={st} className={rowTone(st)}>
                    <td className="p-2.5" aria-label={`Escrow: ${escrow}`}>{escrow}</td>
                    <td className="p-2.5" aria-label={`Keys: ${c.title}`}>{c.title}</td>
                    <td className="p-2.5" aria-label={`Node answer for ${c.title} on ${escrow}: ${STATE_TEXT[st]}`}>{STATE_TEXT[st]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function Attack() {
  const q = useQuery({ queryKey: ['attacks'], retry: 0, queryFn: () => api('/demo/attacks', z.object({ cases: z.array(CaseWithHireSchema), evidence: z.string().nullable(), note: z.string() })) });
  const [states, setStates] = useState<Record<string, RunState>>({});
  const [all, setAll] = useState(false);
  const qc = useQueryClient();
  const server = useAttackLive();
  const run = async (id: string) => {
    setStates(s => ({ ...s, [id]: { status: 'running' } }));
    try { const result = await api(`/demo/attack/${id}`, ResultWithCodeSchema, { method: 'POST' }); setStates(s => ({ ...s, [id]: { status: 'done', result } })); }
    catch (e) { setStates(s => ({ ...s, [id]: errState(e) })); }
  };
  // Run all now: one check at a time; each result is shown with its own time as soon as it lands
  const runMany = async (ids: string[]) => { await runOneAtATime(ids, run); void qc.invalidateQueries({ queryKey: ['attacks-live'] }); };
  const runAll = async () => {
    setAll(true);
    await runOneAtATime((q.data?.cases ?? []).filter(c => c.kind === 'live check').map(c => c.id), run);
    setAll(false); void qc.invalidateQueries({ queryKey: ['attacks-live'] });
  };
  const cases = q.data?.cases ?? [];
  const live = cases.filter(c => c.kind === 'live check');
  const network = cases.filter(c => c.kind === 'live check' && c.mechanism === 'network');
  const local = cases.filter(c => c.kind === 'live check' && c.mechanism === 'local');
  const recorded = cases.filter(c => c.kind === 'recorded tx');
  const done = live.filter(c => states[c.id]?.status === 'done');
  const answered = done.filter(c => !(NOT_CHECKED_VERDICTS as readonly string[]).includes((states[c.id] as { result: { verdict: string } }).result.verdict));
  const passed = answered.filter(c => (states[c.id] as { result: { pass: boolean } }).result.pass).length;
  const moved = Object.values(states).filter(s => s.status === 'done' && s.result.movedFunds).length;
  // until you run them yourself, show the newest result stored by the API for every check (labelled as stored, with its time)
  const sv = server.data && server.data.run > 0 ? server.data : null;
  const mine = answered.length > 0;
  const scoreVal = mine ? `${passed}/${answered.length}` : sv ? `${sv.passed}/${sv.run}` : '0/0';
  const scoreSub = mine ? 'behaved as expected in your run' : sv ? `behaved as expected; ${storedLabel(sv)}` : 'no stored run yet';
  const movedVal = mine ? moved : sv ? sv.movedFunds : 0;
  const big = 'text-[34px] sm:text-[44px]';
  return (
    <div className="space-y-8">
      <PageHead title="Break it yourself." lead="Pick the keys. Ask the real Concordium node to move the wage." aside={q.data && <Source title="Live checks run against the node or the API code on request" />} />
      {q.data && <HireTable cases={q.data.cases} states={states} run={run} runMany={runMany} />}
      <Reveal className="rounded-3xl border border-line bg-card p-5 sm:p-8"><KeyPanel /></Reveal>
      <ThreeFacts />
      <StatRow n={3}>
        <div><Flap acc value={live.length} className={big} label={`${live.length} live checks`} /><p className="mt-2 text-[14.5px] text-muted" data-testid="attack-split">{network.length} network (the node) · {local.length} local (API code)</p></div>
        <div><Flap value={scoreVal} className={big} label={scoreSub} testId="attack-score-flap" /><p className="mt-2 text-[14.5px] text-muted">{scoreSub}</p></div>
        <div><Flap value={movedVal} className={big} label={`${movedVal} checks moved funds`} /><p className="mt-2 text-[14.5px] text-muted">times the wage moved</p></div>
      </StatRow>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Btn tone="quiet" onClick={runAll} busy={all || q.isLoading} disabled={!q.data}>{q.isLoading ? "Waking the API (up to a minute)…" : "Run all now"}</Btn>
        <span className="text-[14.5px] text-muted">{live.length} checks, one at a time</span>
        <span className="num text-[14.5px] text-muted" data-testid="attack-score">{answered.length > 0 ? <><strong className="text-ink">{passed}</strong> of {answered.length} behaved as expected</> : "not run yet"}</span>
      </div>
      <p className="text-[14.5px] text-muted" data-testid="attack-server-live">{sv && sv.newestAt ? <>Stored by the API: <strong className="text-ink">{sv.passed} of {sv.run}</strong> behaved as expected, wage moved {sv.movedFunds} times, {storedLabel(sv)}.</> : "No live results stored yet: yours will be the first."}</p>
      <div className="space-y-3">
        <Fold title="Every key set on the custody v3 escrow" defaultOpen><div className="mb-3"><Tag kind="pass">custody v3 · 4 keys, all needed, no hirer key</Tag></div>{q.isLoading ? <Sk className="h-72 w-full" /> : q.data ? <KeyGrid version={3} cases={q.data.cases} states={states} run={id => void run(id)} /> : null}</Fold>
        <Fold title="Older escrows (custody v2 and v1)"><div className="space-y-6"><div><Tag kind="neutral">custody v2 · 5 keys, threshold 4</Tag><div className="mt-3">{q.data ? <KeyGrid version={2} cases={q.data.cases} states={states} run={id => void run(id)} /> : <Sk className="h-60 w-full" />}</div></div><div><Tag kind="neutral">custody v1 · 4 keys, threshold 3</Tag><div className="mt-3">{q.data ? <KeyGrid version={1} cases={q.data.cases} states={states} run={id => void run(id)} /> : <Sk className="h-48 w-full" />}</div></div></div></Fold>
        <RealVsTest title="What is real, what is test"><p><a className="underline decoration-signal underline-offset-4" href="https://github.com/goat-dev8/qhands/blob/main/docs/E4b.md" target="_blank" rel="noreferrer">E4b (hirer key + both worker keys + one verifier) cannot be assembled on a v3 escrow because the hirer has no key on it; it stays open for tasks created under custody v1 and v2. Read the status and what remains →</a></p></RealVsTest>
      </div>
      <div className="space-y-3">
        {q.isLoading && <div className="space-y-3">{Array.from({ length: 3 }, (_, i) => <Sk key={i} className="h-16 w-full" />)}</div>}
        {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
        {q.data && network.length > 0 && <Fold title={<h2 className="headline text-[22px]">Network checks: {network.length}</h2>}><p className="mb-4">Each offers a signed transaction to the node, which refuses it before broadcast. No funds move.</p><AttackList cases={network} run={run} states={states} /></Fold>}
        {q.data && local.length > 0 && <Fold title={<h2 className="headline text-[22px]">Local checks: {local.length}</h2>}><p className="mb-4">API code on a synthetic input, or a registry read. No transaction. No funds move.</p><AttackList cases={local} run={run} states={states} /></Fold>}
        {q.data && recorded.length > 0 && <Fold title={<h2 className="headline text-[22px]">Recorded transactions: {recorded.length}</h2>}><p className="mb-4">Real transactions from earlier runs, linked, not re-run.</p><AttackList cases={recorded} run={run} states={states} /></Fold>}
        <Fold title="Revoke the worker, and the payment stops"><RevokePanel /></Fold>
      </div>
    </div>
  );
}
