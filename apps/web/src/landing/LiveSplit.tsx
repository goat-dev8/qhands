import { useQuery } from '@tanstack/react-query';
import { api, MOCK } from '../lib/api';
import { WhoSchema } from '../lib/types';
import { A } from '../components/A';
import { RECORDED_FILE, RECORDED_RUN as R } from '../lib/recorded';
import { eudemo } from '../lib/format';
import { Sk, Source, Tag, TxLink, linkBtn } from '../components/ui';
import { useHeroTask } from '../design/live';
import { whenLabel } from '../lib/lastReal';
import { useVerdict } from '../lib/funnel';
import type { Task } from '../lib/types';

const recordedTask: Task = {
  id: R.taskId, status: 'released', agentToken: R.agentToken, agentAccount: '', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300, wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)',
  deadline: '', worker: R.worker, nonceWord: null, escrowAccount: R.escrow, txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: R.txs.release, refund: null, anchor: R.txs.anchor }, proof: null, rejectReason: null, verdict: 'approved', receiptHash: R.receiptSha256, anchorError: null, createdAt: '', updatedAt: '',
};

/** The newest real hire seen from both sides: the agent's call on the left, the worker's phone on the right. */
export function LiveSplit() {
  const h = useHeroTask(); const live = !!h.data && !MOCK;
  const t = h.data?.task ?? recordedTask;
  const verdict = useVerdict(live ? { task: t.id } : null);
  const who = useQuery({ queryKey: ['who', t.id], enabled: live, retry: 0, queryFn: () => api(`/tasks/${t.id}/who`, WhoSchema) });
  if (h.loading) return <Sk className="h-72 w-full rounded-3xl" />;
  const w = live ? who.data : undefined;
  return (
    <section aria-label="Both sides of a real hire" className="overflow-hidden rounded-3xl border border-line bg-card" data-testid="live-split">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 text-[14.5px]">
        {live ? <Source title="The newest released task in this API's task book" /> : <Source kind="recorded" title={`A synthetic sample, not a chain record: ${RECORDED_FILE}`} />}
        <span className="text-muted">{live ? <>Task <A to={`/proof/${t.id}`} className="num underline decoration-line underline-offset-4">{t.id}</A>, {t.status}{h.stale ? `, last read ${whenLabel(h.at)}` : ''}</> : `Recorded sample ${t.id}. The API is waking up; this refreshes by itself.`}</span>
      </div>
      <div className="grid md:grid-cols-2">
        <div className="p-5 sm:p-7 md:border-r md:border-line">
          <p className="mb-3 text-[15px] font-semibold text-muted">The agent calls</p>
          <pre className="hash overflow-x-auto whitespace-pre-wrap rounded-2xl bg-paper p-4 text-[14px] leading-relaxed">{`hire_human({
  question: ${JSON.stringify(t.question)},
  place: ${JSON.stringify(t.place.label || 'place')},
  wage: "${eudemo(t.wageMicro)} EUDemo",
  radius_m: ${t.radiusM}
})`}</pre>
          <p className="mt-4 flex flex-wrap items-center gap-2 text-[15px]">{t.txs.fund && <><span className="text-muted">Wage locked</span><TxLink hash={t.txs.fund.hash} /></>}</p>
          {live && <p className="mt-2 flex flex-wrap items-center gap-2 text-[15px]" data-testid="split-verdict">{verdict.data ? <><Tag kind={verdict.data.verdict === 'PAY' ? 'pass' : verdict.data.verdict === 'BLOCK' ? 'fail' : 'recorded'}>verdict {verdict.data.verdict}</Tag><span className="text-muted">{verdict.data.checks.filter(c => c.status === 'pass').length} of {verdict.data.checks.length} checks passed</span></> : <span className="text-muted">Reading the verdict…</span>}</p>}
        </div>
        <div className="border-t border-line p-5 sm:p-7 md:border-t-0">
          <p className="mb-3 text-[15px] font-semibold text-muted">The worker sees</p>
          <div className="mx-auto w-full max-w-[320px] rounded-[2rem] border-2 border-line bg-paper p-3" aria-label="Worker phone">
            <div className="mx-auto mb-2 h-1.5 w-14 rounded-full bg-line" aria-hidden />
            <div className="space-y-3 rounded-2xl bg-raise p-4">
              <div className="flex items-center justify-between gap-2"><span className="font-display font-bold">Nearby task</span><span className="num rounded-full bg-signal px-2.5 py-0.5 text-[13px] font-semibold text-paper">{eudemo(t.wageMicro)} EUDemo</span></div>
              <p className="text-[15px] font-medium">{t.question}</p>
              <p className="text-[14px] text-ok-text">Wage locked on chain</p>
              <p className="rounded-xl border border-line p-2.5 text-[14px] text-muted"><span className="font-semibold text-ink">Who is behind it</span><br />Agent #{t.agentToken}{w ? `: badge ${w.badge.state === 'valid' ? 'valid' : w.badge.state}${w.registryAgeDays !== null ? `, ${w.registryAgeDays} days on the registry` : ''}` : ''}</p>
              <A to="/w" className={`${linkBtn('primary')} w-full`}>Open the worker app</A>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
