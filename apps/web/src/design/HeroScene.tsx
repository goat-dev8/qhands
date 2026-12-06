import { useEffect, useMemo, useState } from 'react';
import { A } from '../components/A';
import { KnotScene } from './KnotScene';
import { KnotLegend } from './Knot';
import { Stepper } from './Stepper';
import { HIRE_STEPS } from './journeys';
import { knotCords, scenePhase, type Role } from './knotModel';
import { useIsoLayoutEffect, useOnScreen, useStill } from './motion';
import type { KnotFacts } from './live';
import { TxLink } from '../components/ui';
import { eudemo } from '../lib/format';
import { whenLabel } from '../lib/lastReal';
import type { Task } from '../lib/types';

const CAPTION = [
  'The agent drops a pin where it cannot go.',
  'The wage is locked in an escrow account, held by four cords.',
  'A verified worker accepts. Two of the four keys are theirs.',
  'A live photo is sealed to the agent. The contract records its decision.',
  'Verifier A and B tie after reading that decision. The coin drops.',
] as const;

/** The landing's centrepiece: one scene in five steps (the hire journey), autoplayed once, scrubbable, hover or tap a cord. It ends on the newest real release. */
export function HeroScene({ facts, task, at, stale }: { facts?: KnotFacts | null; task?: Task | null; at?: number | null; stale?: boolean }) {
  const still = useStill();
  const { ref, on } = useOnScreen<HTMLDivElement>({ amount: 0.3 });
  const [step, setStep] = useState(4); const [playing, setPlaying] = useState(false); const [focus, setFocus] = useState<Role | null>(null);
  const cords = useMemo(() => knotCords({ keyRoles: facts?.keyRoles, custody: facts?.custody, signerIdx: facts?.signerIdx, state: 'released' }), [facts]);
  const roles = cords.map(c => c.role);
  useIsoLayoutEffect(() => { if (!still) { setStep(0); setPlaying(true); } }, [still]);
  useEffect(() => {
    if (!playing || !on) return;
    if (step >= 4) { setPlaying(false); return; }
    const t = setTimeout(() => setStep(s => s + 1), step === 0 ? 1700 : 2500);
    return () => clearTimeout(t);
  }, [playing, on, step]);
  const phase = scenePhase(step, roles);
  const realRel = !!task && step >= 4;
  const go = (i: number) => { setPlaying(false); setStep(i); };
  return (
    <div ref={ref}>
      <div className="mx-auto w-full max-w-[600px]">
        <KnotScene cords={cords} phase={phase} scenery focus={focus} onFocus={setFocus} label={`The hire in five steps, now step ${step + 1}: ${HIRE_STEPS[step]}. ${CAPTION[step]}`} />
      </div>
      <div className="mx-auto mt-1 w-full max-w-[600px]">
        <p className="flex min-h-[3.25rem] items-start gap-2.5 text-[16px]" role="status" aria-live="polite">
          <span aria-hidden className="mt-[3px] grid size-5 shrink-0 place-items-center">{playing ? <span className="size-4 animate-spin rounded-full border-2 border-signal border-t-transparent motion-reduce:animate-none" /> : <svg width="18" height="18" viewBox="0 0 16 16"><path d="M3 8.5l3.2 3.2L13 4.6" fill="none" stroke="var(--color-signal)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
          <span><strong className="font-display">{HIRE_STEPS[step]}.</strong> <span className="text-muted">{CAPTION[step]}</span></span>
        </p>
        <Stepper labels={HIRE_STEPS} current={step >= 4 && !playing ? 5 : step} onSelect={go} label="The hire in five steps" className="mt-2" pending={playing} />
        {!playing && step >= 4 && <button type="button" onClick={() => { setStep(0); setPlaying(true); }} className="mt-2 inline-flex min-h-11 items-center font-semibold text-signal underline decoration-line underline-offset-4">Replay the hire</button>}
        <KnotLegend cords={cords} focus={focus} onFocus={setFocus} tiedNow={phase.tied} note="Hover or tap a cord to see who holds it." />
        <div className="mt-3 border-t border-line pt-3 text-[14.5px]" data-testid="hero-real">
          {task ? (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={realRel ? 'text-ink' : 'text-muted'}>Newest released task <A to={`/proof/${task.id}`} className="num underline decoration-line underline-offset-4">{task.id}</A>, {eudemo(task.wageMicro)} EUDemo</span>{task.txs.release && <TxLink hash={task.txs.release.hash} label="release tx" />}<span className="text-muted">{stale ? `last read ${whenLabel(at)}` : 'read just now'}</span></p>
          ) : <p className="text-muted">Reading the newest released task from the API. A free host can take about a minute to wake.</p>}
        </div>
      </div>
    </div>
  );
}
