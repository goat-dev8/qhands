import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api, MOCK } from '../lib/api';
import { TaskSchema, WhoSchema, type Task } from '../lib/types';
import { z } from 'zod';
import { RECORDED_FILE, RECORDED_RUN as R } from '../lib/recorded';
import { eudemo } from '../lib/format';
import { Sk, Source, TxLink, linkBtn } from '../components/ui';
import { HeroFigure } from '../components/HeroFigure';

const recordedTask: Task = {
  id: R.taskId, status: 'released', agentToken: R.agentToken, agentAccount: '', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300, wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)',
  deadline: '', worker: R.worker, nonceWord: null, escrowAccount: R.escrow, txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: R.txs.release, refund: null, anchor: R.txs.anchor }, proof: null, rejectReason: null, verdict: 'approved', receiptHash: R.receiptSha256, anchorError: null, createdAt: '', updatedAt: '',
};
const R14 = 'The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.';

function useLatest() {
  return useQuery({
    queryKey: ['latest-task'],
    queryFn: async () => { const r = await api('/tasks?limit=1', z.object({ tasks: z.array(TaskSchema) })); return r.tasks[0] ?? null; },
    refetchInterval: 15_000, retry: 0,
  });
}

/** The newest real task, seen from both sides: what the agent asked, and what the worker's phone shows. */
function LiveSplit() {
  const q = useLatest();
  const live = !!q.data;
  const t = q.data ?? recordedTask;
  const who = useQuery({ queryKey: ['who', t.id], enabled: live, retry: 0, queryFn: () => api(`/tasks/${t.id}/who`, WhoSchema) });
  if (q.isLoading) return <section aria-label="Loading the live split"><Sk className="h-72 w-full rounded-2xl" /></section>;
  if (!live && !MOCK) return (
    <section aria-label="Live split: agent request and worker phone" className="rounded-2xl border border-line bg-card p-5">
      <p className="headline text-[26px]">No task in the book right now.</p>
      <p className="mt-2 text-[15.5px] text-muted">When an agent posts one, you see both sides here: what the agent asked, and what the worker's phone shows, read live from the API.</p>
      <div className="mt-4 flex flex-wrap gap-3"><Link to="/try" className={linkBtn('primary')}>Try it in 30 seconds (no wallet)</Link></div>
    </section>
  );
  const w = live && !MOCK ? who.data : undefined; // registry facts only from a real API read, never from sample or mock data
  return (
    <section aria-label="Live split: agent request and worker phone" className="overflow-hidden rounded-2xl border border-line bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-[13.5px]">
        {live ? <Source title="The newest task in this API's task book" /> : <Source kind="recorded" title={`A synthetic sample, not a chain record: ${RECORDED_FILE}`} />}
        <span className="min-w-0 text-muted">{live ? <>Latest real task <span className="num">{t.id}</span>, {t.status}</> : `Synthetic sample ${t.id}, ${RECORDED_FILE}. No task in the book yet, or the API is offline`}</span>
      </div>
      <div className="grid sm:grid-cols-2">
        <div className="border-line p-4 sm:border-r">
          <p className="mb-2 text-[13px] text-muted">The agent says</p>
          <pre className="hash overflow-x-auto whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink">{`hire_human({
  question: ${JSON.stringify(t.question)},
  wage: "${eudemo(t.wageMicro)} EUDemo",
  radius_m: ${t.radiusM}
})`}</pre>
        </div>
        <div className="border-t border-line p-4 sm:border-t-0">
          <p className="mb-2 text-[13px] text-muted">The worker sees</p>
          <p className="text-[15px] font-medium">{t.question}</p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[13.5px] text-ok-text">Wage locked on chain {t.txs.fund ? <TxLink hash={t.txs.fund.hash} label="tx" /> : <span className="text-muted">(locks when you accept)</span>}</p>
          <p className="mt-2 text-[13.5px] text-muted">Agent #{t.agentToken}{w ? <>: badge {w.badge.state === 'valid' ? 'valid ✓' : w.badge.state}{w.registryAgeDays !== null ? `, ${w.registryAgeDays} days on the registry` : ''}</> : ''}</p>
          <Link to="/w" className="mt-3 inline-flex min-h-11 items-center font-semibold text-signal underline">Open the worker app →</Link>
        </div>
      </div>
    </section>
  );
}


function Cta({ to, primary, children, note }: { to: string; primary?: boolean; children: ReactNode; note: string }) {
  return <div className="flex flex-col gap-1.5"><Link to={to} className={linkBtn(primary ? 'primary' : 'quiet')}>{children}</Link><span className="pl-5 text-[13px] text-dim">{note}</span></div>;
}
const CTAS = <div className="flex flex-wrap gap-x-4 gap-y-3">
  <Cta to="/try" primary note="Live testnet, team demo accounts">Try it in 30 seconds (no wallet)</Cta>
  <Cta to="/w/me" note="Connect, verify, take a task, get paid">Real run with your Concordium Wallet</Cta>
</div>;

const HOLDS: { t: string; d: string; to: string; cta: string }[] = [
  { t: "Who's behind this agent", d: 'Before you leave, you see the agent token, its owner account and a valid badge read from the Concordium registry. No badge, no task.', to: '/w', cta: 'See it on a task' },
  { t: "Money that can't be taken", d: 'The wage sits in a fresh escrow with four keys and a threshold of three. The agent holds one key and can never move the wage with it.', to: '/attack', cta: 'Try to break it' },
  { t: 'Proof that stays private', d: 'Your photo is encrypted in your browser to the agent. Only hashes go public, and a signed proof is anchored on chain.', to: '/judges', cta: 'Check a proof' },
];

export default function Home() {
  const gut = 'px-[clamp(18px,3.4vw,48px)]';
  const h1 = <motion.h1 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}
    className={`display text-[54px] sm:text-[80px] lg:text-[clamp(72px,7vw,112px)]`}>Give any AI agent <span className="text-signal">hands.</span></motion.h1>;
  const sub = <p className="max-w-[40ch] text-[19px] font-semibold leading-snug text-muted sm:text-[21px]">You see who's behind the agent. Your wage is locked before you leave.</p>;
  return (
    <div className={gut}>
      <section aria-label="QHands" className="grid items-center gap-x-12 gap-y-8 pb-16 pt-6 lg:min-h-[calc(100dvh-76px)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:pb-10">
        <div className="flex flex-col items-start gap-6">{h1}{sub}{CTAS}</div>
        <HeroFigure className="w-full max-w-[720px] justify-self-center" />
      </section>

      <section aria-label="How the wage is held" className="mx-auto grid max-w-[1240px] gap-x-10 gap-y-8 border-t border-line py-14 md:grid-cols-3">
        {HOLDS.map(c => (
          <div key={c.t} className="flex flex-col items-start gap-2">
            <h2 className="headline text-[26px] sm:text-[28px]">{c.t}</h2>
            <p className="text-[16px] text-muted">{c.d}</p>
            <Link to={c.to} className="inline-flex min-h-11 items-center font-semibold underline decoration-signal underline-offset-4">{c.cta} →</Link>
          </div>
        ))}
      </section>

      <section aria-labelledby="newest" className="mx-auto max-w-[1240px] border-t border-line py-14">
        <h2 id="newest" className="headline mb-5 text-[30px] sm:text-[36px]">The newest task, from both sides</h2>
        <LiveSplit />
      </section>

      <section aria-label="Pull the anchor up yourself" className="mx-auto flex max-w-[1240px] flex-col items-start gap-5 border-t border-line pb-20 pt-14">
        <h2 className="display text-[44px] sm:text-[64px] lg:text-[clamp(52px,5.4vw,80px)]">Pull the anchor up yourself.</h2>
        <p className="max-w-[52ch] border-l-[3px] border-signal pl-4 text-[19px] font-semibold leading-snug sm:text-[21px]">{R14}</p>
        <p className="max-w-[60ch] text-[16px] text-muted">For digital work an agent hires another badge-verified agent with <code className="font-mono text-ink">hire_agent</code>, paid over x402, under the same public proof.</p>
        <div className="flex flex-wrap gap-3"><Link to="/try" className={linkBtn('primary')}>Run the loop yourself</Link><Link to="/judges" className={linkBtn('quiet')}>Open the evidence</Link></div>
        <p className="max-w-3xl text-sm text-muted">Latest on-chain evidence (gowe accounts, testnet): <TxLink hash="d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159" label="release d306db27…" /> (escrow release, E5) and <TxLink hash="e9666653c1e213d2c4ce58bf8f5d1ae6ad8cc505a30bff69e660d46cc237ce5b" label="day anchor e9666653…" /> (QH1R history root).</p>
      </section>
    </div>
  );
}
