import { A } from '../components/A';
import { Link } from 'react-router-dom';
import { Hero, HowItWorks, JudgeClose, Screen, H2, FlapCount } from '../landing/sections';
import { LiveSplit } from '../landing/LiveSplit';
import { VerdictDemo } from '../landing/VerdictDemo';
import { KeyPanel } from '../design/KeyPanel';
import { useHeroTask, useProofStrip } from '../design/live';
import { Reveal } from '../design/motion';
import { whenLabel } from '../lib/lastReal';
import { eudemo } from '../lib/format';
import { Sk } from '../components/ui';

function ProofStrip() {
  const s = useProofStrip(); const d = s.data?.n;
  return (
    <section id="proof" aria-label="Proof strip" className="border-y border-line bg-card/50 px-[var(--gut)] py-10">
      <div className="mx-auto max-w-[1240px]">
        {s.loading && <div className="grid gap-4 sm:grid-cols-4"><Sk className="h-24" /><Sk className="h-24" /><Sk className="h-24" /><Sk className="h-24" /></div>}
        {s.failed && <p className="text-muted" role="status">The API is waking up (a free host can take about a minute). The numbers appear here by themselves; none are shown until they are read.</p>}
        {d && (
          <>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4" data-testid="live-numbers">
              <div><dt className="order-2 mt-2 text-[15px] text-muted">tasks released on testnet, of {d.tasks}</dt><dd><FlapCount value={d.released} className="text-[40px] sm:text-[52px]" /></dd></div>
              <div><dt className="mt-2 text-[15px] text-muted">EUDemo released (test token)</dt><dd>{s.data?.wageMicro ? <span className="num font-display text-[40px] font-semibold sm:text-[52px]">{eudemo(s.data.wageMicro).replace(/\.0$/, '')}</span> : <span className="text-muted">not read</span>}</dd></div>
              <div><dt className="mt-2 text-[15px] text-muted">{d.attacks ? `attack attempts refused of ${d.attacks.run}; wage moved ${d.attacks.movedFunds} times` : 'attack checks not run yet'}</dt><dd>{d.attacks ? <FlapCount value={d.attacks.passed} className="text-[40px] sm:text-[52px]" /> : '—'}</dd></div>
              <div><dt className="mt-2 text-[15px] text-muted">days of history anchored on chain</dt><dd>{s.data?.roots != null ? <FlapCount value={s.data.roots} className="text-[40px] sm:text-[52px]" /> : <span className="text-muted">not read</span>}</dd></div>
            </dl>
            <p className="mt-6 text-[14.5px] text-muted">Source: <span className="hash">/funnel/live</span>, <span className="hash">/tasks</span>, <span className="hash">/history</span> · {s.stale ? `last read ${whenLabel(s.at)}` : `read ${whenLabel(s.at)}`}. <A to="/judges" className="underline">Open the judge path</A></p>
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
