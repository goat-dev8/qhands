import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api, MOCK } from '../lib/api';
import { TaskSchema, WhoSchema, type Task } from '../lib/types';
import { z } from 'zod';
import { RECORDED_FILE, RECORDED_RUN as R } from '../lib/recorded';
import { eudemo } from '../lib/format';
import { Sk, Source, TxLink, linkBtn } from '../components/ui';
import { HeroQuorum } from '../components/HeroQuorum';
import { RealRuns } from '../components/RealRuns';
import { useLatest } from '../lib/live';
import { Story } from '../components/Story';

const recordedTask: Task = {
  id: R.taskId, status: 'released', agentToken: R.agentToken, agentAccount: '', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300, wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)',
  deadline: '', worker: R.worker, nonceWord: null, escrowAccount: R.escrow, txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: R.txs.release, refund: null, anchor: R.txs.anchor }, proof: null, rejectReason: null, verdict: 'approved', receiptHash: R.receiptSha256, anchorError: null, createdAt: '', updatedAt: '',
};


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
  place: ${JSON.stringify(t.place.label || 'place')},
  wage: "${eudemo(t.wageMicro)} EUDemo",
  radius_m: ${t.radiusM}
})`}</pre>
          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[13.5px] text-muted">Status: <strong className="text-ink">{t.status}</strong>{t.txs.fund && <> · wage locked <TxLink hash={t.txs.fund.hash} /></>}</p>
        </div>
        <div className="border-t border-line p-4 sm:border-t-0">
          <p className="mb-2 text-[13px] text-muted">The worker sees</p>
          <div className="mx-auto w-full max-w-[320px] rounded-[1.75rem] border-2 border-line bg-paper p-3" aria-label="Worker phone">
            <div className="mx-auto mb-2 h-1.5 w-14 rounded-full bg-line" aria-hidden />
            <div className="space-y-2 rounded-2xl bg-raise p-3">
              <div className="flex items-center justify-between gap-2"><span className="font-display font-bold">Nearby task</span><span className="num rounded-full bg-signal px-2.5 py-0.5 text-[12.5px] font-semibold text-paper">{eudemo(t.wageMicro)} EUDemo</span></div>
              <p className="text-[14.5px] font-medium">{t.question}</p>
              <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-ok-text">Wage locked on chain {t.txs.fund ? <TxLink hash={t.txs.fund.hash} label="tx" /> : <span className="text-muted">(locks when you accept)</span>}</p>
              <div className="rounded-xl border border-line p-2 text-[12.5px]">
                <div className="font-semibold">Who is behind it</div>
                <div className="mt-0.5 text-muted">Agent #{t.agentToken}{w ? <>: badge {w.badge.state === 'valid' ? 'valid ✓' : w.badge.state}{w.registryAgeDays !== null ? `, ${w.registryAgeDays} days on the registry` : ''}</> : ''}</div>
              </div>
              <Link to="/w" className={`${linkBtn('primary')} w-full`}>Open the worker app</Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}


const CTAS = <div className="flex flex-wrap gap-3">
  <Link to="/try" className={linkBtn('primary')}>Try it in 30 seconds (no wallet)</Link>
  <Link to="/w/me" className={linkBtn('quiet')}>Real run with your Concordium Wallet</Link>
</div>;

const PathCard = ({ to, tag, title, body, cta, tone }: { to: string; tag: string; title: string; body: string; cta: string; tone: 'primary' | 'quiet' }) => (
  <div className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-card p-5 sm:p-6">
    <span className="rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-signal">{tag}</span>
    <h3 className="headline text-[28px] sm:text-[34px]">{title}</h3>
    <p className="max-w-[48ch] text-[16px] text-muted">{body}</p>
    <Link to={to} className={`${linkBtn(tone)} mt-auto`}>{cta} →</Link>
  </div>
);

export default function Home() {
  const gut = 'px-[clamp(18px,3.4vw,48px)]';
  const h1 = <motion.h1 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}
    className="display text-[48px] sm:text-[76px] lg:text-[clamp(64px,5.8vw,100px)]">Give any AI agent <span className="text-signal">hands.</span></motion.h1>;
  const sub = <p className="max-w-[36ch] text-[19px] font-semibold leading-snug text-muted sm:text-[21px]">You see who's behind the agent. Your wage is locked before you leave.</p>;
  const refused = <Link to="/attack" className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3.5 py-1.5 text-[14.5px] font-semibold text-ink hover:border-signal"><span aria-hidden className="size-2 rounded-full bg-signal" /><span className="num">34/34</span> attacks refused, the wage never moved <span className="text-muted">· run them yourself →</span></Link>;
  const more = <Link to="/judges" className="text-[15px] font-semibold text-muted underline decoration-signal underline-offset-4 hover:text-ink">Who can move the wage: the full statement →</Link>;
  return (
    <div className={gut}>
      <section aria-label="QHands" className="grid items-center gap-x-10 gap-y-6 pb-14 pt-2 lg:min-h-[calc(100dvh-76px)] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:pb-8">
        <div className="contents lg:flex lg:flex-col lg:items-start lg:gap-7">
          {h1}
          <div className="order-3 flex flex-col items-start gap-5 lg:order-none lg:gap-7">{sub}{CTAS}{refused}{more}</div>
        </div>
        <HeroQuorum className="order-2 mx-auto w-full max-w-[min(820px,calc((100dvh-250px)*0.97))] max-lg:max-w-[640px] lg:order-none" />
      </section>

      <div className="mx-auto max-w-[1240px] pb-8"><RealRuns compact /></div>

      <Story />

      <section aria-labelledby="ways" className="mx-auto max-w-[1240px] border-t border-line py-14">
        <h2 id="ways" className="headline mb-5 text-[30px] sm:text-[36px]">Two ways in, both live on testnet</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <PathCard to="/try" tag="Quick demo · no wallet" tone="primary" title="See the whole loop in 30 seconds" body="One click runs hire, lock, proof, approval, payout and anchor on Concordium testnet, using labelled team demo accounts. Nothing of yours is touched." cta="Run the quick demo" />
          <PathCard to="/w/me" tag="Real run · your Concordium Wallet" tone="quiet" title="Do it as a real worker" body="Connect your wallet, verify once, take a real task, get paid in the EUDemo test token and open the public proof. Live on testnet; it uses your own wallet account." cta="Start with my wallet" />
        </div>
        <p className="mt-4 text-[15px] text-muted">Prefer to look first? <Link to="/w" className="font-semibold text-ink underline decoration-signal underline-offset-4">Become a worker: see tasks near you</Link> on the map.</p>
      </section>

      <section aria-labelledby="newest" className="mx-auto max-w-[1240px] border-t border-line py-14">
        <h2 id="newest" className="headline mb-5 text-[30px] sm:text-[36px]">The newest task, from both sides</h2>
        <LiveSplit />
      </section>

      <section aria-label="Pull the anchor up yourself" className="mx-auto flex max-w-[1240px] flex-col items-start gap-5 border-t border-line pb-20 pt-14">
        <span className="rounded-xl bg-ok px-4 py-3 font-mono text-[15px] font-semibold text-paper">HND1 + proof hash</span>
        <p className="font-mono text-[13.5px] text-muted">anchored on Concordium testnet for every released task</p>
        <h2 className="display text-[44px] sm:text-[64px] lg:text-[clamp(52px,5.4vw,80px)]">Pull the anchor up yourself.</h2>
        <div className="flex flex-wrap gap-3"><Link to="/try" className={linkBtn('primary')}>Run the loop yourself</Link><Link to="/judges" className={linkBtn('quiet')}>Open the evidence</Link></div>
        <p className="max-w-3xl text-sm text-muted">Latest on-chain evidence (team test accounts, testnet): <TxLink hash="d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159" label="release d306db27…" /> (escrow release, E5) and <TxLink hash="e9666653c1e213d2c4ce58bf8f5d1ae6ad8cc505a30bff69e660d46cc237ce5b" label="day anchor e9666653…" /> (QH1R history root).</p>
      </section>
    </div>
  );
}
