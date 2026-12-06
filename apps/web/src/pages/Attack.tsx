import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAttackLive, storedLabel } from '../components/AttackScore';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { AttackCaseSchema, AttackResultSchema } from '../lib/types';
import { AttackList, errState, type RunState } from '../components/AttackList';
import { KeyGrid } from '../components/KeyGrid';
import { Btn, Card, ErrorBox, Flap, PageHead, Sk, Source, StatRow, Tag } from '../components/ui';
import { ENFORCEMENT, ENFORCEMENT_NOTE } from '../lib/copy';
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
    <div>
      <PageHead title="Try to break it." lead={<>Network checks offer a signed transaction to the Concordium node, which refuses it. Local checks run API code or read the registry. <strong className="text-ink">No funds move in either.</strong> <Tag kind="recorded">recorded tx</Tag> cases are real transactions from an earlier run, linked, not re-run.</>}
        aside={q.data && <Source title="Live checks run against the node or the API code on request" />} />
      <div className="mt-5"><StatRow n={3}>
        <div><Flap acc value={live.length} className={big} label={`${live.length} live checks`} /><p className="mt-2 text-[14.5px] text-muted" data-testid="attack-split">{network.length} network checks (the node) · {local.length} local checks (API code, no transaction)</p></div>
        <div><Flap value={scoreVal} className={big} label={scoreSub} testId="attack-score-flap" /><p className="mt-2 text-[14.5px] text-muted">{scoreSub}</p></div>
        <div><Flap value={movedVal} className={big} label={`${movedVal} checks moved funds`} /><p className="mt-2 text-[14.5px] text-muted">times the wage moved</p></div>
      </StatRow></div>
      <div className="mt-5 flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="flex flex-col gap-5">
          <Card className="!p-5 sm:!p-6">
            <div className="mb-4 flex flex-wrap items-center gap-3"><h2 className="headline text-[28px] sm:text-[32px]">Who can move the wage?</h2><Tag kind="pass">custody v3 · new tasks · 4 keys, threshold 4, no hirer key</Tag></div>
            {q.isLoading ? <Sk className="h-72 w-full" /> : q.data ? <KeyGrid version={3} cases={q.data.cases} states={states} run={id => void run(id)} /> : null}
          </Card>
          <Card className="!p-5 sm:!p-6">
            <div className="mb-4 flex flex-wrap items-center gap-3"><h2 className="headline text-[24px] sm:text-[28px]">The custody v2 escrow</h2><Tag kind="neutral">custody v2 · tasks before v3 · 5 keys, threshold 4</Tag></div>
            {q.isLoading ? <Sk className="h-72 w-full" /> : q.data ? <KeyGrid version={2} cases={q.data.cases} states={states} run={id => void run(id)} /> : null}
          </Card>
          <Card className="!p-5 sm:!p-6">
            <div className="mb-4 flex flex-wrap items-center gap-3"><h2 className="headline text-[24px] sm:text-[28px]">The older escrow shape</h2><Tag kind="neutral">custody v1 · tasks posted before v2 · 4 keys, threshold 3</Tag></div>
            {q.isLoading ? <Sk className="h-60 w-full" /> : q.data ? <KeyGrid version={1} cases={q.data.cases} states={states} run={id => void run(id)} /> : null}
          </Card>
        </div>
        <Card className="order-first flex flex-col gap-4 !p-5 sm:!p-6 lg:order-none">
          <h2 className="headline text-[28px] sm:text-[32px]">No key alone. No pair.</h2>
          <p className="text-[15.5px] text-muted">The first grid is the escrow every new task gets (custody v3: four keys, needs all four, no hirer key); the second is custody v2 (five keys, needs four) and the third the oldest shape (four keys, needs three), which earlier tasks keep. {ENFORCEMENT} {ENFORCEMENT_NOTE} <a className="underline decoration-signal underline-offset-4" href="https://github.com/goat-dev8/qhands/blob/main/docs/E4b.md" target="_blank" rel="noreferrer">E4b (hirer key + both worker keys + one verifier) cannot be assembled on a v3 escrow because the hirer has no key on it; it stays open for tasks created under custody v1 and v2. Read the status and what remains →</a></p>
          <div className="flex flex-wrap items-center gap-3">
            <Btn tone="primary" onClick={runAll} busy={all || q.isLoading} disabled={!q.data}>{q.isLoading ? 'Waking the API (free host, up to a minute)…' : 'Run all now'}</Btn>
            <span className="text-sm text-muted">{live.length} checks, one at a time</span>
            <span className="num text-sm text-muted" data-testid="attack-score">{answered.length > 0 ? <><strong className="text-ink">{passed}</strong> of {answered.length} behaved as expected</> : 'not run yet'}</span>
          </div>
          <p className="text-sm text-muted" data-testid="attack-server-live">{sv && sv.newestAt
            ? <>Stored results kept by the API (anyone's run counts): <strong className="text-ink">{sv.passed} of {sv.run}</strong> behaved as expected, the wage moved {sv.movedFunds} times, {storedLabel(sv)}. Your own run above starts from zero.</>
            : 'No live results stored on the API yet: yours will be the first.'}</p>
          <p className="text-sm text-muted">First node check on a fresh server creates the one-time attack escrows (custody v3: 4 keys, threshold 4, no hirer key; custody v2: 5 keys, threshold 4; and the older custody v1 shape: 4 keys, threshold 3; all hold nothing), which can take a minute. Cases are labelled with the escrow they run against.</p>
        </Card>
      </div>
      <div className="mt-8 space-y-10">
        {q.isLoading && <div className="space-y-3">{Array.from({ length: 6 }, (_, i) => <Sk key={i} className="h-20 w-full" />)}</div>}
        {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
        {q.data && network.length > 0 && (
          <section aria-label="Network checks">
            <h2 className="headline mb-1 text-[28px]">Network checks: {network.length}</h2>
            <p className="mb-4 text-sm text-muted">Each one offers a signed transaction to the Concordium node, which refuses it before broadcast. No funds move.</p>
            <AttackList cases={network} run={run} states={states} />
          </section>
        )}
        {q.data && local.length > 0 && (
          <section aria-label="Local checks">
            <h2 className="headline mb-1 text-[28px]">Local checks: {local.length}</h2>
            <p className="mb-4 text-sm text-muted">These run API code on a synthetic input, or read the registry. They build and send no transaction. No funds move.</p>
            <AttackList cases={local} run={run} states={states} />
          </section>
        )}
        {q.data && recorded.length > 0 && (
          <section aria-label="Recorded transactions">
            <h2 className="headline mb-1 text-[28px]">Recorded transactions: {recorded.length}</h2>
            <p className="mb-4 text-sm text-muted">Real transactions from an earlier run, linked here. They are not re-run.</p>
            <AttackList cases={recorded} run={run} states={states} />
          </section>
        )}
        <section aria-label="Revoke demo"><RevokePanel /></section>
      </div>
    </div>
  );
}
