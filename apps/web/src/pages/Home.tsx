import { A } from '../components/A';
import { Link } from 'react-router-dom';
import { Hero, HowItWorks, JudgeClose, Screen, H2, FlapCount } from '../landing/sections';
import { LiveSplit } from '../landing/LiveSplit';
import { VerdictDemo } from '../landing/VerdictDemo';
import { KeyPanel } from '../design/KeyPanel';
import { useHeroTask } from '../design/live';
import { z } from 'zod';
import { api } from '../lib/api';
import { LiveNumbersSchema, useAudit } from '../lib/funnel';
import { Reveal } from '../design/motion';
import { useLastReal, whenLabel } from '../lib/lastReal';
import { eudemo } from '../lib/format';
import { Sk } from '../components/ui';

const HomeLiveSchema = LiveNumbersSchema.extend({
  attacks: z.object({ run: z.number(), passed: z.number(), movedFunds: z.number(), newestAt: z.string().nullable(), liveCases: z.number(), nodeRefusals: z.number().optional(), apiChecks: z.number().optional() }).nullable(),
});

/** "N of N checks behaved as expected (X node refusals, Y API checks)", from the stored attack results of /funnel/live. */
export function attackCopy(a: { run: number; passed: number; nodeRefusals?: number; apiChecks?: number } | null | undefined): string {
  if (!a) return 'attack checks not run yet';
  const split = a.nodeRefusals != null && a.apiChecks != null ? ` (${a.nodeRefusals} node refusals, ${a.apiChecks} API checks)` : '';
  return `${a.passed} of ${a.run} checks behaved as expected${split}`;
}

/** Every number has one source: counts and attacks from /funnel/live, EUDemo released from the /audit ledger, anchored days from /history. */
function ProofStrip() {
  const live = useLastReal('home-live', () => api('/funnel/live', HomeLiveSchema), { refetchInterval: 45_000 });
  const hist = useLastReal('home-history', () => api('/history', z.object({ roots: z.array(z.object({ date: z.string() }).passthrough()) })).then(h => h.roots.length), { refetchInterval: 300_000 });
  const audit = useAudit();
  const d = live.data;
  const releasedMicro = audit.data && !('computing' in audit.data && audit.data.computing) ? (audit.data as { totals: { releasedMicro: string } }).totals.releasedMicro : null;
  return (
    <section id="proof" aria-label="Proof strip" className="border-y border-line bg-card/50 px-[var(--gut)] py-10">
      <div className="mx-auto max-w-[1240px]">
        {live.loading && <div className="grid gap-4 sm:grid-cols-4"><Sk className="h-24" /><Sk className="h-24" /><Sk className="h-24" /><Sk className="h-24" /></div>}
        {live.failed && <p className="text-muted" role="status">The API is waking up (a free host can take about a minute). The numbers appear here by themselves; none are shown until they are read.</p>}
        {d && (
          <>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4" data-testid="live-numbers">
              <div><dt className="order-2 mt-2 text-[15px] text-muted">tasks released on testnet, of {d.tasks}</dt><dd><FlapCount value={d.released} className="text-[40px] sm:text-[52px]" /></dd></div>
              <div><dt className="mt-2 text-[15px] text-muted">EUDemo released (test token), from the wage ledger</dt><dd data-testid="eudemo-released">{releasedMicro ? <span className="num font-display text-[40px] font-semibold sm:text-[52px]">{eudemo(releasedMicro).replace(/\.0$/, '')}</span> : <span className="text-muted">{audit.isError ? 'not read' : 'reading the ledger…'}</span>}</dd></div>
              <div><dt className="mt-2 text-[15px] text-muted" data-testid="attack-copy">{attackCopy(d.attacks)}{d.attacks ? `; wage moved ${d.attacks.movedFunds} times` : ''}</dt><dd>{d.attacks ? <FlapCount value={d.attacks.passed} className="text-[40px] sm:text-[52px]" /> : '—'}</dd></div>
              <div><dt className="mt-2 text-[15px] text-muted">days of history anchored on chain</dt><dd>{hist.data != null ? <FlapCount value={hist.data} className="text-[40px] sm:text-[52px]" /> : <span className="text-muted">not read</span>}</dd></div>
            </dl>
            <p className="mt-6 text-[14.5px] text-muted">Source: <span className="hash">/funnel/live</span>, <span className="hash">/audit</span>, <span className="hash">/history</span> · {live.stale ? `last read ${whenLabel(live.at)}` : `read ${whenLabel(live.at)}`}. <A to="/judges" className="underline">Open the judge path</A></p>
          </>
        )}
      </div>
    </section>
  );
}

export default function Home() {
  const hero = useHeroTask();
  return (
    <div>
      <Hero facts={hero.data?.facts} task={hero.data?.task} at={hero.at} stale={hero.stale} />
      <ProofStrip />
      <HowItWorks />
      <Screen id="break" className="border-t border-line">
        <H2>Break it yourself.</H2>
        <p className="mt-4 max-w-[40ch] text-[18px] text-muted">Pick the keys. Ask the real Concordium node to move the wage.</p>
        <Reveal className="mt-10 rounded-3xl border border-line bg-card p-5 sm:p-9"><KeyPanel /></Reveal>
        <p className="mt-4 text-[15px] text-muted">Subsets are node dry runs: no funds move. <Link to="/attack" className="underline">All live checks</Link></p>
      </Screen>
      <Screen id="verdict" className="border-t border-line">
        <H2>Ask before you pay.</H2>
        <Reveal className="mt-10"><VerdictDemo /></Reveal>
      </Screen>
      <Screen id="both" className="border-t border-line">
        <H2>Both sides of a real hire.</H2>
        <Reveal className="mt-10"><LiveSplit /></Reveal>
      </Screen>
      <JudgeClose />
    </div>
  );
}
