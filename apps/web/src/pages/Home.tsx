import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAttackLive, storedLabel } from '../components/AttackScore';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api, MOCK } from '../lib/api';
import { TaskSchema, WhoSchema, type Task } from '../lib/types';
import { z } from 'zod';
import { RECORDED_FILE, RECORDED_RUN as R } from '../lib/recorded';
import { eudemo } from '../lib/format';
import { Sk, Source, Tag, TxLink, linkBtn, Card } from '../components/ui';
import { CheatButton } from '../components/CheatButton';
import { WatchReplay } from '../components/WatchReplay';
import { useLiveNumbers, useVerdict } from '../lib/funnel';
import { useDemoStatus } from '../lib/live';
import { A } from '../components/A';
import { HomeCopy } from '../components/HomeCopy';
import { RealRuns } from '../components/RealRuns';
import { useNewestReleased } from '../lib/live';
import { Story } from '../components/Story';

const recordedTask: Task = {
  id: R.taskId, status: 'released', agentToken: R.agentToken, agentAccount: '', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300, wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)',
  deadline: '', worker: R.worker, nonceWord: null, escrowAccount: R.escrow, txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: R.txs.release, refund: null, anchor: R.txs.anchor }, proof: null, rejectReason: null, verdict: 'approved', receiptHash: R.receiptSha256, anchorError: null, createdAt: '', updatedAt: '',
};


/** The newest real task, seen from both sides: what the agent asked, and what the worker's phone shows. */
function LiveSplit() {
  const q = useNewestReleased(!MOCK); // the same task as the hero: one task id on the page
  const live = !!q.data;
  const t = q.data ?? recordedTask;
  const verdict = useVerdict(live && !MOCK ? { task: t.id } : null);
  const who = useQuery({ queryKey: ['who', t.id], enabled: live, retry: 0, queryFn: () => api(`/tasks/${t.id}/who`, WhoSchema) });
  if (q.isLoading) return <section aria-label="Loading the live split"><Sk className="h-72 w-full rounded-2xl" /></section>;
  const w = live && !MOCK ? who.data : undefined; // registry facts only from a real API read, never from sample or mock data
  return (
    <section aria-label="Live split: agent request and worker phone" className="overflow-hidden rounded-2xl border border-line bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-[13.5px]">
        {live ? <Source title="The newest released task in this API's task book, the same task as the hero above" /> : <Source kind="recorded" title={`A synthetic sample, not a chain record: ${RECORDED_FILE}`} />}
        <span className="min-w-0 text-muted">{live ? <>Newest released task <Link to={`/proof/${t.id}`} className="num underline decoration-line underline-offset-4">{t.id}</Link>, {t.status}</> : `Recorded sample ${t.id} (${RECORDED_FILE}). The API is waking up (a free host can take about a minute) or has no released task yet; this refreshes by itself.`}</span>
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
      {live && <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-[13.5px]" data-testid="split-verdict"><span className="text-muted">Proof check, read from the chain just now:</span>{verdict.isLoading ? <span className="text-muted">reading…</span> : verdict.data ? <><Tag kind={verdict.data.verdict === 'PAY' ? 'pass' : verdict.data.verdict === 'BLOCK' ? 'fail' : 'recorded'}>verdict {verdict.data.verdict}</Tag><span className="text-muted">{verdict.data.checks.filter(c => c.status === 'pass').length} of {verdict.data.checks.length} checks passed</span></> : <span className="text-muted">could not be read right now</span>}<Link to={`/verdict?task=${t.id}`} className="underline">six checks</Link><Link to={`/proof/${t.id}`} className="underline">full proof</Link></div>}
    </section>
  );
}


const PathCard = ({ to, tag, title, body, cta, tone }: { to: string; tag: string; title: string; body: string; cta: string; tone: 'primary' | 'quiet' }) => (
  <div className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-card p-5 sm:p-6">
    <span className="rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-signal">{tag}</span>
    <h3 className="headline text-[28px] sm:text-[34px]">{title}</h3>
    <p className="max-w-[48ch] text-[16px] text-muted">{body}</p>
    <Link to={to} className={`${linkBtn(tone)} mt-auto`}>{cta} →</Link>
  </div>
);

function LiveNumbers() {
  const q = useLiveNumbers(); const st = useDemoStatus(); const a = useAttackLive();
  const att = a.data && a.data.run > 0 ? a.data : null;
  if (q.isLoading) return <div className="grid gap-3 sm:grid-cols-3" aria-label="Loading live numbers"><Sk className="h-20" /><Sk className="h-20" /><Sk className="h-20" /></div>;
  if (q.isError || !q.data) return <p className="rounded-xl border border-line p-3 text-sm text-muted" role="status">The API is waking up (a free host can take about a minute). The numbers appear here by themselves; none are shown until they are read.</p>;
  const d = q.data;
  return (
    <dl className="grid gap-3 sm:grid-cols-3" data-testid="live-numbers">
      <div className="rounded-xl border border-line bg-card p-3"><dt className="text-[13px] text-muted">Tasks released on testnet</dt><dd className="num text-[28px] font-semibold">{d.released} <span className="text-[15px] font-normal text-muted">of {d.tasks}</span></dd></div>
      <div className="rounded-xl border border-line bg-card p-3"><dt className="text-[13px] text-muted">Live attack checks, wage moved</dt><dd className="num text-[28px] font-semibold">{att ? `${att.passed}/${att.run}` : `${d.attacks?.liveCases ?? '?'} not run yet`} <span className="text-[15px] font-normal text-muted">{att ? `${att.movedFunds} moved · ${storedLabel(att)}` : ''}</span></dd></div>
      <div className="rounded-xl border border-line bg-card p-3"><dt className="text-[13px] text-muted">No-wallet demo runs left today</dt><dd className="num text-[28px] font-semibold">{st.data ? `${st.data.limit.leftToday} of ${st.data.limit.perDay}` : '…'}</dd></div>
    </dl>
  );
}

export default function Home() {
  const gut = 'px-[clamp(18px,3.4vw,48px)]';
  const [watch, setWatch] = useState(false);
  return (
    <div className={gut}>
      <section aria-label="QHands" className="mx-auto max-w-[1240px] pb-10 pt-2">
        <div className="flex flex-wrap items-center gap-2"><Tag kind="testnet">Testnet · EUDemo test token</Tag><Tag kind="team">Team-run agents, no outside users yet</Tag></div>
        <motion.h1 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="headline mt-4 max-w-[22ch] text-[34px] leading-[1.05] sm:text-[52px] lg:text-[64px]" data-testid="pain">An AI agent cannot be somewhere physical. Paying a stranger to go for it is a gamble.</motion.h1>
        <p className="display mt-5 text-[40px] sm:text-[64px] lg:text-[84px]" data-testid="tagline">Accountable hands <span className="text-signal">for AI agents.</span></p>
        <p className="mt-4 max-w-[62ch] text-[18px] text-muted sm:text-[20px]" data-testid="what-happens">An AI agent hires a verified human for a real-world task. The wage is locked before the work and released only on proof.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-3" data-testid="three-actions">
          <Card className="flex flex-col !p-5"><h2 className="headline text-[24px]">1. Try to cheat it</h2><div className="mt-3 flex-1"><CheatButton /></div></Card>
          <Card className="flex flex-col !p-5"><h2 className="headline text-[24px]">2. Watch a real hire</h2>
            <p className="mt-3 text-[14px] text-muted">The newest released task, every step with its transaction.</p>
            <div className="mt-3 flex-1">{watch ? <WatchReplay /> : <button type="button" onClick={() => setWatch(true)} className={linkBtn('primary')} data-testid="watch-button">Watch a real hire</button>}</div></Card>
          <Card className="flex flex-col !p-5"><h2 className="headline text-[24px]">3. Be the worker</h2>
            <p className="mt-3 text-[14px] text-muted">On your phone: connect the Concordium wallet, verify 18+ and your country once, take a task, get paid. You hold 0 CCD; every fee is sponsored.</p>
            <div className="mt-3 flex flex-1 flex-col items-start gap-2"><Link to="/w/me" className={linkBtn('primary')} data-testid="worker-button">Be the worker</Link><Link to="/w" className="text-[14px] underline">or see tasks near you first</Link></div></Card>
        </div>
        <div className="mt-6"><LiveNumbers /></div>
        <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[15px] font-semibold"><A to="/verdict" className="underline decoration-signal underline-offset-4">Free hire verdict: would you pay? →</A><A to="/impostor" className="underline decoration-signal underline-offset-4">Same name, one is real →</A><A to="/audit" className="underline decoration-signal underline-offset-4">Every wage on one line →</A><A to="/judges" className="underline decoration-signal underline-offset-4">For judges →</A></p>
      </section>

      <section aria-labelledby="newest" className="mx-auto max-w-[1240px] border-t border-line py-10">
        <h2 id="newest" className="headline mb-5 text-[30px] sm:text-[36px]">The newest released task, from both sides</h2>
        <LiveSplit />
      </section>

      <div className="mx-auto max-w-[1240px] pb-8"><RealRuns compact /></div>

      <Story />

      <section aria-labelledby="ways" className="mx-auto max-w-[1240px] border-t border-line py-14">
        <h2 id="ways" className="headline mb-5 text-[30px] sm:text-[36px]">Two ways in, both live on testnet</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <PathCard to="/try" tag="Quick demo · no wallet" tone="primary" title="See the whole loop in 30 seconds" body="One click runs hire, lock, proof, approval, payout and anchor on Concordium testnet, using labelled team demo accounts. Nothing of yours is used." cta="Run it" />
          <PathCard to="/w/me" tag="Real run · your Concordium Wallet" tone="quiet" title="Do it as a real worker" body="Connect your wallet, verify once, take a real task, get paid in the EUDemo test token and open the public proof. Live on testnet." cta="Open the worker app" />
        </div>
      </section>

      <HomeCopy />
    </div>
  );
}
