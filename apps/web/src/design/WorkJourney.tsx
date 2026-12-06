import { Link } from 'react-router-dom';
import { Stepper } from './Stepper';
import { WORK_STEPS } from './journeys';
import { useWorkerJourney } from '../lib/journey';

/** The six-step worker journey, from real state, with the one next action. Shown on every worker page. */
export function WorkJourney({ hideNext = false }: { hideNext?: boolean }) {
  const j = useWorkerJourney();
  return (
    <section aria-label="Your journey" className="rounded-2xl border border-line bg-card p-4">
      <Stepper labels={WORK_STEPS} current={j.current} label="Work steps" pending={j.loading} />
      {!hideNext && j.current < 6 && <p className="mt-3 text-[15px] text-muted">Next: <Link to={j.to} className="font-semibold text-ink underline decoration-signal underline-offset-4">{j.next}</Link></p>}
    </section>
  );
}
