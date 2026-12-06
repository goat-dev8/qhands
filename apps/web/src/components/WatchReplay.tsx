import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../lib/api';
import { TaskSchema, type Task } from '../lib/types';
import { A } from './A';
import { Btn, Source, Tag, TxLink } from './ui';
import { eudemo } from '../lib/format';

type Step = { label: string; hash: string | null };
const stepsOf = (t: Task): Step[] => {
  const p = t.policy as { txs?: Record<string, { hash: string } | null> } | null | undefined;
  const h = (x?: { hash: string } | null) => x?.hash ?? null;
  return [
    { label: 'Agent posts the task on the contract (the registry is read: agent Active)', hash: h(p?.txs?.post) },
    { label: 'Worker accepts (the contract checks the worker record and country)', hash: h(p?.txs?.accept) },
    { label: 'Wage locked in the escrow account', hash: h(t.txs.fund) },
    { label: 'Worker submits the proof hash', hash: h(p?.txs?.submitProof) },
    { label: 'Contract decides: attest_release (registry and worker record re-read)', hash: h(p?.txs?.attest) },
    { label: 'Wage released to the worker', hash: h(t.txs.release) },
    { label: 'Receipt hash anchored on chain', hash: h(t.txs.anchor) },
  ].filter(s => s.hash);
};

/** Replay of the newest released task, every step with its transaction. The data is the live task book; the replay only paces the reveal. */
export function WatchReplay({ taskId }: { taskId?: string }) {
  const q = useQuery({
    queryKey: ['replay-task', taskId ?? 'newest'], retry: 0, staleTime: 60_000,
    queryFn: async () => { const r = await api('/tasks?limit=30', z.object({ tasks: z.array(TaskSchema) })); return r.tasks.find(t => (taskId ? t.id === taskId : t.status === 'released' && t.txs.fund && t.txs.release && t.txs.anchor)) ?? null; },
  });
  const [n, setN] = useState(0); const [playing, setPlaying] = useState(false);
  const t = q.data; const steps = t ? stepsOf(t) : [];
  useEffect(() => { if (!playing) return; if (n >= steps.length) { setPlaying(false); return; } const id = setTimeout(() => setN(x => x + 1), 1200); return () => clearTimeout(id); }, [playing, n, steps.length]);
  if (q.isLoading) return <p className="text-sm text-muted">Reading the newest released task…</p>;
  if (!t) return <p className="text-sm text-muted">No released task could be read right now. Open <A to="/audit" className="underline">the ledger</A>.</p>;
  const shown = playing || n > 0 ? n : steps.length;
  return (
    <div data-testid="watch-replay" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[14px]"><Source title="Newest released task of this API's task book" /><span>Task <A to={`/proof/${t.id}`} className="hash underline">{t.id}</A></span><Tag kind="team">team-run agent {t.agentToken}</Tag><span className="num text-muted">{eudemo(t.wageMicro)} EUDemo test token</span></div>
      <ol className="space-y-1.5">{steps.map((s, i) => (
        <li key={s.label} className={`flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-[14px] transition-opacity ${i < shown ? 'opacity-100' : 'opacity-25'}`}>
          <span aria-hidden className="num text-signal">{i + 1}</span><span className="min-w-0 flex-1">{s.label}</span>{i < shown && s.hash && <TxLink hash={s.hash} />}</li>))}</ol>
      <div className="flex flex-wrap gap-3"><Btn tone="quiet" onClick={() => { setN(0); setPlaying(true); }}>Replay</Btn><A to={`/proof/${t.id}`} className="inline-flex min-h-12 items-center font-semibold underline">Open the full proof →</A></div>
    </div>
  );
}
