import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { AttackCaseSchema, AttackResultSchema } from '../lib/types';
import { AttackList, errState, type RunState } from '../components/AttackList';
import { Btn, ErrorBox, Sk, Source, Tag } from '../components/ui';

export default function Attack() {
  const q = useQuery({ queryKey: ['attacks'], retry: 0, queryFn: () => api('/demo/attacks', z.object({ cases: z.array(AttackCaseSchema), evidence: z.string().nullable(), note: z.string() })) });
  const [states, setStates] = useState<Record<string, RunState>>({});
  const [all, setAll] = useState(false);
  const run = async (id: string) => {
    setStates(s => ({ ...s, [id]: { status: 'running' } }));
    try { const result = await api(`/demo/attack/${id}`, AttackResultSchema, { method: 'POST' }); setStates(s => ({ ...s, [id]: { status: 'done', result } })); }
    catch (e) { setStates(s => ({ ...s, [id]: errState(e) })); }
  };
  const runAll = async () => { setAll(true); for (const c of q.data?.cases.filter(c => c.kind === 'live check') ?? []) await run(c.id); setAll(false); };
  const live = q.data?.cases.filter(c => c.kind === 'live check') ?? [];
  const done = live.filter(c => states[c.id]?.status === 'done');
  const passed = done.filter(c => (states[c.id] as { result: { pass: boolean } }).result.pass).length;
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="font-display text-4xl font-bold sm:text-5xl">Try to break it.</h1>
      <p className="mt-3 text-lg text-muted">Each case below is a dry run: it asks the Concordium node (or the API's own check) and shows the exact verdict. <strong>No funds move.</strong> Cases tagged <Tag kind="recorded">recorded tx</Tag> are real transactions from an earlier run, linked, not re-run.</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Btn tone="ink" onClick={runAll} busy={all} disabled={!q.data}>Run all {live.length || ''} live checks</Btn>
        <span className="num text-sm text-muted" data-testid="attack-score">{done.length > 0 ? <><strong className="text-ink">{passed}</strong> of {done.length} behaved as expected</> : 'not run yet'}</span>
        {q.data && <Source title="Live checks run against the node or the API code on request" />}
      </div>
      <p className="mt-3 text-sm text-muted">First node check on a fresh server creates a one-time attack escrow (4 keys, threshold 3, holds nothing), which can take a minute.</p>
      <div className="mt-6">
        {q.isLoading && <div className="space-y-3">{Array.from({ length: 6 }, (_, i) => <Sk key={i} className="h-20 w-full" />)}</div>}
        {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
        {q.data && <AttackList cases={q.data.cases} run={run} states={states} />}
      </div>
    </div>
  );
}
