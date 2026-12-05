import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAttackLive, utcShort } from '../components/AttackScore';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { AttackCaseSchema, AttackResultSchema } from '../lib/types';
import { AttackList, errState, type RunState } from '../components/AttackList';
import { KeyGrid } from '../components/KeyGrid';
import { Btn, Card, ErrorBox, Flap, PageHead, Sk, Source, StatRow, Tag } from '../components/ui';
import { ENFORCEMENT, ENFORCEMENT_NOTE } from '../lib/copy';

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
  const runAll = async () => { setAll(true); for (const c of q.data?.cases.filter(c => c.kind === 'live check') ?? []) await run(c.id); setAll(false); void qc.invalidateQueries({ queryKey: ['attacks-live'] }); };
  const live = q.data?.cases.filter(c => c.kind === 'live check') ?? [];
  const done = live.filter(c => states[c.id]?.status === 'done');
  const passed = done.filter(c => (states[c.id] as { result: { pass: boolean } }).result.pass).length;
  const moved = Object.values(states).filter(s => s.status === 'done' && s.result.movedFunds).length;
  // until you run them yourself, show the newest result stored by the API for every check (with its time)
  const sv = server.data && server.data.run > 0 ? server.data : null;
  const mine = done.length > 0;
  const scoreVal = mine ? `${passed}/${done.length}` : sv ? `${sv.passed}/${sv.run}` : '0/0';
  const scoreSub = mine ? 'behaved as expected in your run' : sv ? `refused as expected, newest stored run ${utcShort(sv.newestAt!)}` : 'no stored run yet';
  const movedVal = mine ? moved : sv ? sv.movedFunds : 0;
  const big = 'text-[34px] sm:text-[44px]';
  return (
    <div>
      <PageHead title="Try to break it." lead={<>Every check is a dry run against the Concordium node. <strong className="text-ink">No funds move.</strong> <Tag kind="recorded">recorded tx</Tag> cases are real transactions from an earlier run, linked, not re-run.</>}
        aside={q.data && <Source title="Live checks run against the node or the API code on request" />} />
      <div className="mt-5"><StatRow n={3}>
        <div><Flap acc value={live.length || 0} className={big} label={`${live.length} live checks`} /><p className="mt-2 text-[14.5px] text-muted">live checks against the node</p></div>
        <div><Flap value={scoreVal} className={big} label={scoreSub} testId="attack-score-flap" /><p className="mt-2 text-[14.5px] text-muted">{scoreSub}</p></div>
        <div><Flap value={movedVal} className={big} label={`${movedVal} checks moved funds`} /><p className="mt-2 text-[14.5px] text-muted">times the wage moved</p></div>
      </StatRow></div>
      <div className="mt-5 flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="flex flex-col gap-5">
          <Card className="!p-5 sm:!p-6">
            <div className="mb-4 flex flex-wrap items-center gap-3"><h2 className="headline text-[28px] sm:text-[32px]">Who can move the wage?</h2><Tag kind="pass">custody v2 · new tasks · 5 keys, threshold 4</Tag></div>
            {q.isLoading ? <Sk className="h-72 w-full" /> : q.data ? <KeyGrid version={2} cases={q.data.cases} states={states} run={id => void run(id)} /> : null}
          </Card>
          <Card className="!p-5 sm:!p-6">
            <div className="mb-4 flex flex-wrap items-center gap-3"><h2 className="headline text-[24px] sm:text-[28px]">The older escrow shape</h2><Tag kind="neutral">custody v1 · tasks posted before v2 · 4 keys, threshold 3</Tag></div>
            {q.isLoading ? <Sk className="h-60 w-full" /> : q.data ? <KeyGrid version={1} cases={q.data.cases} states={states} run={id => void run(id)} /> : null}
          </Card>
        </div>
        <Card className="order-first flex flex-col gap-4 !p-5 sm:!p-6 lg:order-none">
          <h2 className="headline text-[28px] sm:text-[32px]">No key alone. No pair.</h2>
          <p className="text-[15.5px] text-muted">The first grid is the escrow every new task gets (five keys, needs four); the second is the older shape (four keys, needs three) that earlier tasks keep. {ENFORCEMENT} {ENFORCEMENT_NOTE} <a className="underline decoration-signal underline-offset-4" href="https://github.com/goat-dev8/qhands/blob/main/docs/E4b.md" target="_blank" rel="noreferrer">The one set that needs only one verifier (E4b) needs the hirer's own key: read why, and how it closes →</a></p>
          <div className="flex flex-wrap items-center gap-3">
            <Btn tone="primary" onClick={runAll} busy={all || q.isLoading} disabled={!q.data}>{q.isLoading ? 'Waking the API (free host, up to a minute)…' : `Run all ${live.length || ''} live checks`}</Btn>
            <span className="num text-sm text-muted" data-testid="attack-score">{done.length > 0 ? <><strong className="text-ink">{passed}</strong> of {done.length} behaved as expected</> : 'not run yet'}</span>
          </div>
          <p className="text-sm text-muted" data-testid="attack-server-live">{server.data && server.data.run > 0 && server.data.newestAt
            ? <>Newest live results kept by the API (anyone's run counts): <strong className="text-ink">{server.data.passed} of {server.data.run}</strong> refused as expected, the wage moved {server.data.movedFunds} times, run between {utcShort(server.data.oldestAt ?? server.data.newestAt)} and {utcShort(server.data.newestAt)}. Your own run above starts from zero.</>
            : 'No live results stored on the API yet: yours will be the first.'}</p>
          <p className="text-sm text-muted">First node check on a fresh server creates the one-time attack escrows (custody v2: 5 keys, threshold 4; and the older custody v1 shape: 4 keys, threshold 3; both hold nothing), which can take a minute. Cases are labelled with the escrow they run against.</p>
        </Card>
      </div>
      <div className="mt-8">
        {q.isLoading && <div className="space-y-3">{Array.from({ length: 6 }, (_, i) => <Sk key={i} className="h-20 w-full" />)}</div>}
        {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
        {q.data && <AttackList cases={q.data.cases} run={run} states={states} />}
      </div>
    </div>
  );
}
