import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api } from '../lib/api';
import { TaskSchema, WhoSchema, type Task, type Who } from '../lib/types';
import { z } from 'zod';
import { RECORDED_FILE, RECORDED_RUN as R } from '../lib/recorded';
import { eudemo, short } from '../lib/format';
import { Card, Sk, Source, Tag, TxLink, linkBtn } from '../components/ui';

const recordedTask: Task = {
  id: R.taskId, status: 'released', agentToken: R.agentToken, agentAccount: '', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300, wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)',
  deadline: '', worker: R.worker, nonceWord: null, escrowAccount: R.escrow, txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: R.txs.release, refund: null, anchor: R.txs.anchor }, proof: null, rejectReason: null, verdict: 'approved', receiptHash: R.receiptSha256, anchorError: null, createdAt: '', updatedAt: '',
};

function useLatest() {
  return useQuery({
    queryKey: ['latest-task'],
    queryFn: async () => { const r = await api('/tasks?limit=1', z.object({ tasks: z.array(TaskSchema) })); return r.tasks[0] ?? null; },
    refetchInterval: 15_000, retry: 0,
  });
}

function LiveSplit() {
  const q = useLatest();
  const live = !!q.data;
  const t = q.data ?? recordedTask;
  const who = useQuery({ queryKey: ['who', t.id], enabled: live, retry: 0, queryFn: () => api(`/tasks/${t.id}/who`, WhoSchema) });
  if (q.isLoading) return <SplitSkeleton />;
  const w: Pick<Who, 'agentToken' | 'badge' | 'registryAgeDays'> | undefined = who.data ?? (live ? undefined : { agentToken: R.agentToken, badge: { state: 'valid', reason: 'recorded' }, registryAgeDays: 8 });
  return (
    <section aria-label="Live split: agent request and worker phone" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {live ? <Source title="The newest task in this API's task book" /> : <Source kind="recorded" title={`A synthetic sample, not a chain record: ${RECORDED_FILE}`} />}
        <span className="text-sm text-muted">{live ? `Latest real task: ${t.id}, ${t.status}` : `Synthetic sample ${t.id}, ${RECORDED_FILE}. No task in the book yet, or the API is offline`}</span>
      </div>
      <div className="grid gap-4 md:grid-cols-[1.15fr_0.85fr]">
        <Card className="bg-ink !text-paper">
          <p className="mb-2 text-xs uppercase tracking-wide text-paper/70">The agent says</p>
          <pre className="hash overflow-x-auto whitespace-pre-wrap text-[13px] leading-relaxed text-paper">{`hire_human({
  question: ${JSON.stringify(t.question)},
  place: ${JSON.stringify(t.place.label || 'place')},
  wage: "${eudemo(t.wageMicro)} EUDemo",
  radius_m: ${t.radiusM}
})`}</pre>
          <p className="mt-3 text-sm text-paper/80">Status: <strong className="text-paper">{t.status}</strong>{t.txs.fund && <> · wage locked <span className="[&_a]:text-paper"><TxLink hash={t.txs.fund.hash} /></span></>}</p>
        </Card>
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
          <div className="mx-auto w-full max-w-[300px] rounded-[2rem] border-4 border-ink bg-paper p-3 shadow-lg" aria-label="Worker phone">
            <div className="mx-auto mb-2 h-1.5 w-16 rounded-full bg-ink" aria-hidden />
            <div className="space-y-2 rounded-2xl bg-card p-3">
              <div className="flex items-center justify-between"><span className="font-display font-bold">Nearby task</span><span className="num rounded-full bg-ink-tint px-2 py-0.5 text-xs font-semibold">{eudemo(t.wageMicro)} EUDemo</span></div>
              <p className="text-sm">{t.question}</p>
              <p className="flex items-center gap-1.5 text-xs text-ok-text"><span aria-hidden>🔒</span> Wage locked on chain {t.txs.fund ? <TxLink hash={t.txs.fund.hash} label="tx" /> : <span className="text-muted">(locks when you accept)</span>}</p>
              <div className="rounded-xl border border-line p-2 text-xs">
                <div className="font-semibold">Who's behind this agent</div>
                {w ? <div className="mt-0.5 text-muted">Agent #{w.agentToken}: badge {w.badge.state === 'valid' ? 'valid ✓' : w.badge.state}, {w.registryAgeDays ?? '?'} days on the registry</div> : <Sk className="mt-1 h-3.5 w-40" />}
              </div>
              <Link to={`/w`} className={`${linkBtn('ink')} w-full`}>Open the worker app</Link>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
const SplitSkeleton = () => (
  <section aria-label="Loading the live split" className="mt-8"><Sk className="mb-3 h-6 w-72" /><div className="grid gap-4 md:grid-cols-[1.15fr_0.85fr]"><Sk className="h-48" /><Sk className="mx-auto h-72 w-full max-w-[300px] rounded-[2rem]" /></div></section>
);

const CARDS = [
  { t: "Who's behind this agent", d: 'Before you leave, you see the agent token, its owner account, a valid badge read from the Concordium registry, and whether its card hash matches the chain. No badge, no task.', to: '/w', cta: 'See it on a task' },
  { t: "Money that can't be taken", d: 'The wage sits in a 4-key escrow account that needs 3 signatures. The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks. You can watch the node refuse single keys and pairs.', to: '/attack', cta: 'Try to break it' },
  { t: 'Proof that stays private', d: 'Your photo is encrypted in your browser to the agent. Only hashes go public, and a signed receipt is anchored on chain.', to: '/judges', cta: 'Check a receipt' },
];

export default function Home() {
  return (
    <div>
      <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
        <Tag kind="neutral">QHands · Concordium testnet · EUDemo test token</Tag>
        <h1 className="mt-4 font-display text-5xl font-bold leading-[1.02] sm:text-7xl">Give any AI agent <span className="underline decoration-signal decoration-[6px] underline-offset-[6px]">hands.</span></h1>
        <p className="mt-5 max-w-2xl text-lg text-muted"><strong>Accountable hands for AI agents.</strong> An agent can read the web, but it cannot walk into a shop. It hires a verified human through one MCP tool, and the wage is locked on chain first. For digital work it hires another badge-verified agent with <code>hire_agent</code>, paid over x402.</p>
        <p className="mt-3 max-w-2xl text-lg font-medium">You see who's behind the agent. Your wage is locked before you leave.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/try" className={linkBtn('ink')}>Try it in 30 seconds (no wallet)</Link>
          <Link to="/w" className={linkBtn('quiet')}>Become a worker</Link>
        </div>
      </motion.div>
      <LiveSplit />
      <section aria-label="Why it works" className="mt-10 grid gap-4 md:grid-cols-3">
        {CARDS.map(c => (
          <Card key={c.t}><h2 className="font-display text-xl font-bold">{c.t}</h2><p className="mt-2 text-[15px] text-muted">{c.d}</p><Link to={c.to} className="mt-3 inline-flex min-h-11 items-center font-semibold underline">{c.cta} →</Link></Card>
        ))}
      </section>
      <p className="mt-8 text-sm text-muted">Latest on-chain evidence (gowe accounts, testnet): <TxLink hash="d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159" label="release d306db27…" /> (escrow release, E5) and <TxLink hash="e9666653c1e213d2c4ce58bf8f5d1ae6ad8cc505a30bff69e660d46cc237ce5b" label="day anchor e9666653…" /> (QH1R history root).</p>
    </div>
  );
}
