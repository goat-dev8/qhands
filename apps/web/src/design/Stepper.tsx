import { motion } from 'framer-motion';
import { deriveSteps } from './journeys';
import { useStill } from './motion';

/** Journey stepper: done, now, next. Wide screens show every step; phones show the current label, "Step n of m" and a segmented bar. */
export function Stepper({ labels, current, onSelect, label, className = '', pending }: { labels: readonly string[]; current: number; onSelect?: (i: number) => void; label: string; className?: string; pending?: boolean }) {
  const steps = deriveSteps(labels, current); const still = useStill();
  const n = labels.length, at = Math.min(current, n - 1);
  return (
    <div className={`stepper ${className}`}>
      <ol className="hidden items-start sm:flex" aria-label={label}>
        {steps.map((s, i) => (
          <li key={s.key} className="relative min-w-0 flex-1" aria-current={s.state === 'now' ? 'step' : undefined}>
            {i > 0 && <span aria-hidden className="absolute -left-1/2 top-[15px] h-[2px] w-full bg-line"><span className="bar block h-full bg-signal" style={{ transform: `scaleX(${i <= current ? 1 : 0})` }} /></span>}
            <button type="button" disabled={!onSelect} onClick={() => onSelect?.(i)} className="relative z-[1] flex w-full flex-col items-center gap-2 px-1 text-center disabled:cursor-default">
              <span className={`${s.state === 'now' ? 'dotpop' : ''} grid size-[32px] place-items-center rounded-full border-2 text-[14px] font-bold ${s.state === 'done' ? 'border-signal bg-signal text-paper' : s.state === 'now' ? 'border-signal bg-paper text-signal' : 'border-line bg-paper text-muted'}`}>
                {s.state === 'done' ? <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg> : i + 1}
              </span>
              <span className={`text-[14px] font-semibold leading-tight ${s.state === 'next' ? 'text-muted' : 'text-ink'}`}>{s.label}<span className="sr-only-x">{s.state === 'done' ? ', done' : s.state === 'now' ? ', current step' : ', not yet'}</span></span>
            </button>
          </li>
        ))}
      </ol>
      <div className="sm:hidden" role="group" aria-label={label}>
        <p className="flex items-baseline justify-between gap-3"><span className="font-display text-[19px] font-bold leading-tight">{current >= n ? 'Done' : labels[at]}</span><span className="num text-[14px] text-muted">Step {Math.min(current + 1, n)} of {n}</span></p>
        <div className="mt-2 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0,1fr))` }}>
          {steps.map((s, i) => (
            <button key={s.key} type="button" disabled={!onSelect} onClick={() => onSelect?.(i)} aria-label={`Step ${i + 1}: ${s.label}${s.state === 'done' ? ', done' : s.state === 'now' ? ', current' : ''}`} aria-current={s.state === 'now' ? 'step' : undefined} className="grid min-h-9 items-center disabled:cursor-default">
              <span className="block h-1.5 overflow-hidden rounded-full bg-line"><motion.span className="block h-full origin-left rounded-full bg-signal" initial={false} animate={{ scaleX: s.state === 'next' ? 0 : 1, opacity: s.state === 'now' && pending ? 0.6 : 1 }} transition={{ duration: still ? 0 : 0.6, ease: [0.65, 0, 0.35, 1] }} /></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
