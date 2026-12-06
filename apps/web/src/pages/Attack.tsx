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

export default function Attack() {
  const q = useQuery({ queryKey: ['attacks'], retry: 0, queryFn: () => api('/demo/attacks', z.object({ cases: z.array(AttackCaseSchema), evidence: z.string().nullable(), note: z.string() })) });
  const [states, setStates] = useState<Record<string, RunState>>({});
  const [all, setAll] = useState(false);
  const qc = useQueryClient();
  const server = useAttackLive();
  const run = async (id: string) => {
    setStates(s => ({ ...s, [id]: { status: 'running' } }));
    try { const result = await api(`/demo/attack/${id}`, AttackResultSchema, { method: 'POST' }); setStates(s => ({ ...s, [id]: { status: 'done', result } })); }
    catch (e) { setStates(s => ({ ...s, [id]: errState(e) })); }
  };
  // Run all now: one check at a time; each result is shown with its own time as soon as it lands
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
