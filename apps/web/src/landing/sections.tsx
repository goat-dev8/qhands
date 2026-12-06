import type { ReactNode } from 'react';
import { A } from '../components/A';
import { linkBtn, Flap } from '../components/ui';
import { Rise, Reveal, useCount } from '../design/motion';
import { HeroScene } from '../design/HeroScene';
import { ContourField, FIGURES } from '../design/figures';
import { HIRE_STEPS } from '../design/journeys';
import { Fold } from '../design/blocks';
import { NOT_YET } from '../components/HomeCopy';
import type { KnotFacts } from '../design/live';
import type { Task } from '../lib/types';

export const Screen = ({ id, children, className = '' }: { id?: string; children: ReactNode; className?: string }) => (
  <section id={id} className={`px-[var(--gut)] py-16 sm:py-24 ${className}`}><div className="mx-auto max-w-[1240px]">{children}</div></section>
);
export const H2 = ({ children, id }: { children: ReactNode; id?: string }) => <h2 id={id} className="display max-w-[18ch] text-[38px] sm:text-[56px]">{children}</h2>;

/** Screen 1. Static-safe: renders the same in the prerendered HTML and in the app. */
export function Hero({ facts, task, at, stale }: { facts?: KnotFacts | null; task?: Task | null; at?: number | null; stale?: boolean }) {
  return (
    <section className="relative isolate overflow-hidden px-[var(--gut)] pb-12 pt-8 sm:pt-12" aria-label="QHands">
      <ContourField className="absolute inset-0 -z-10 h-full w-full" />
      <div className="mx-auto max-w-[1240px]">
        <Rise lines={['Your agent can’t go there.', 'A verified human can.']} className="display text-[clamp(34px,5.2vw,72px)] leading-[.98]" testId="pain" />
        <div className="mt-8 grid items-start gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14">
          <div className="lg:pt-6">
            <p className="max-w-[34ch] text-[19px] leading-snug text-ink sm:text-[22px]" data-testid="what-happens">The wage waits on Concordium until four keys agree the photo is real.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <A to="/try" className={linkBtn('primary')}>Watch a real hire <span className="arr" aria-hidden>→</span></A>
              <A to="/w/me" className={linkBtn('quiet')}>Work a task</A>
            </div>
            <p className="mt-6 text-[15px] text-muted" data-testid="tagline">Concordium testnet · EUDemo test token · team-run agents</p>
          </div>
          <HeroScene facts={facts} task={task} at={at} stale={stale} />
        </div>
      </div>
    </section>
  );
}

const STEP_COPY = [
  ['Ask', 'An agent names a place and a wage. It cannot walk there, so it asks for a human.'],
  ['Lock the wage', 'The wage moves into an escrow account held by four keys before anyone leaves.'],
  ['Accepted', 'A verified worker takes the task. Two of the four keys are theirs.'],
  ['Photo sealed', 'A live photo is sealed to the agent. The contract records its decision on chain.'],
  ['Four keys release', 'Verifier A and B sign after reading that decision. The wage lands in the worker’s hand.'],
] as const;
const FIGS = [FIGURES.ask, FIGURES.lock, FIGURES.accept, FIGURES.seal, FIGURES.release] as const;

/** Screen 3: the five hire steps, one drawing and one sentence each (the same words as the app stepper). */
export function HowItWorks() {
  const Refund = FIGURES.refund;
  return (
    <Screen id="how">
      <H2>Five steps. Four cords.</H2>
      <ol className="mt-12 space-y-14 sm:space-y-20" aria-label="How a hire works">
        {STEP_COPY.map(([t, d], i) => { const F = FIGS[i]; return (
          <Reveal as="li" key={t} className={`grid items-center gap-6 md:grid-cols-2 md:gap-14 ${i % 2 ? 'md:[&>div:first-child]:order-2' : ''}`}>
            <div className="mx-auto w-full max-w-[380px] rounded-3xl border border-line bg-card p-5"><F /></div>
            <div><p className="num text-[15px] text-signal">Step {i + 1} of 5</p><h3 className="headline mt-1 text-[32px] sm:text-[44px]">{HIRE_STEPS[i]}</h3><p className="mt-3 max-w-[34ch] text-[18px] text-muted">{d}</p></div>
          </Reveal>); })}
        <Reveal as="li" className="grid items-center gap-6 md:grid-cols-2 md:gap-14">
          <div className="mx-auto w-full max-w-[380px] rounded-3xl border border-line bg-card p-5"><Refund /></div>
          <div><p className="num text-[15px] text-muted">If the worker never comes</p><h3 className="headline mt-1 text-[32px] sm:text-[44px]">The coin goes back</h3><p className="mt-3 max-w-[34ch] text-[18px] text-muted">The refund was pre-signed at accept. After the deadline it returns to the hirer.</p></div>
        </Reveal>
      </ol>
    </Screen>
  );
}

/** Screen 7: the judge path in three stops, then the FAQ in folds. */
export function JudgeClose() {
  const stops: [string, string, string, string][] = [['1', 'Proof strip', 'Live numbers with source and time.', '#proof'], ['2', 'For judges', 'Five claims, each with a link.', '/judges'], ['3', 'Verify', 'Recheck it without our site.', '/verify']];
  return (
    <Screen id="judges">
      <H2>Check it in three stops.</H2>
      <ol className="mt-10 grid gap-4 md:grid-cols-3">
        {stops.map(([n, t, d, to]) => <li key={n}>{to.startsWith('#') ? <a href={to} className="lift flex h-full flex-col gap-2 rounded-2xl border border-line bg-card p-6"><span className="num text-signal">{n}</span><span className="headline text-[28px]">{t}</span><span className="text-[16px] text-muted">{d}</span></a> : <A to={to} className="lift flex h-full flex-col gap-2 rounded-2xl border border-line bg-card p-6"><span className="num text-signal">{n}</span><span className="headline text-[28px]">{t} <span aria-hidden>→</span></span><span className="text-[16px] text-muted">{d}</span></A>}</li>)}
      </ol>
      <h3 className="headline mt-16 text-[28px] sm:text-[34px]">Not yet</h3>
      <div className="mt-4 grid gap-3 md:grid-cols-2" data-testid="not-yet">{NOT_YET.map(f => <Fold key={f.q} title={f.q}><p>{f.a}</p></Fold>)}</div>
      <p className="mt-6 text-[15px] text-muted"><A to="/verify" className="underline">How to verify everything yourself</A> · <A to="/integration" className="underline">Integration map</A></p>
    </Screen>
  );
}

/** A real number on a split-flap that counts up when it scrolls in. */
export function FlapCount({ value, suffix = '', className = '' }: { value: number; suffix?: string; className?: string }) {
  const { ref, shown } = useCount(value);
  return <span ref={ref}><Flap acc value={`${shown}${suffix}`} className={className} label={`${value}${suffix}`} /></span>;
}
