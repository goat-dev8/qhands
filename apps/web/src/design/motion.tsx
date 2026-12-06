import { createElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { animate, useReducedMotion } from 'framer-motion';

/** Layout effect that is a no-op on the server (the static prerender). */
export const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
export const useStill = (): boolean => !!useReducedMotion();

/** true once the element is on screen. Starts true (static markup and first paint are complete); a timer and an observer settle it. */
export function useOnScreen<T extends Element>(opts: { fallbackMs?: number; amount?: number } = {}) {
  const ref = useRef<T>(null);
  const still = useStill();
  const [state, setState] = useState<'idle' | 'pre' | 'on'>('idle');
  useIsoLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    if (still) { setState('on'); return; }
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight * 0.92 && r.bottom > 0) { setState('on'); return; }
    setState('pre');
    const show = () => setState('on');
    const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { show(); io?.disconnect(); } }, { threshold: opts.amount ?? 0.15 }) : null;
    io?.observe(el);
    const t = setTimeout(show, opts.fallbackMs ?? 2500);
    return () => { io?.disconnect(); clearTimeout(t); };
  }, [still]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, state, on: state !== 'pre' };
}

/** Headline rise: words slide up in a mask (CSS keyframes, so it always ends in place). The full text stays in the DOM for readers and crawlers. */
export function Rise({ lines, as = 'h1', className = '', start = 0, testId }: { lines: string[]; as?: 'h1' | 'h2' | 'p'; className?: string; start?: number; testId?: string }) {
  let n = start;
  return createElement(as, { className, 'data-testid': testId },
    <span className="sr-only-x">{lines.join(' ')}</span>,
    <span aria-hidden="true">
      {lines.map((line, li) => (
        <span key={li} className="block">
          {line.split(' ').map((w, wi) => <span key={wi}><span className="rise"><span style={{ ['--i' as string]: n++ } as CSSProperties}>{w}</span></span>{' '}</span>)}
        </span>
      ))}
    </span>);
}

/** Scroll reveal. Only blocks that begin below the fold are hidden, and a timer always shows them. */
export function Reveal({ children, delay = 0, className = '', as = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'li' | 'section' | 'p' }) {
  const { ref, state } = useOnScreen<HTMLElement>();
  return createElement(as, { ref, className: `rv ${className}`, 'data-s': state === 'pre' ? '0' : '1', style: { ['--d' as string]: `${delay}ms` } as CSSProperties }, children);
}

/** Count-up from 0 to the real value when it scrolls into view. Screen readers and the static HTML get the final value. */
export function useCount(value: number, ms = 1200) {
  const { ref, on, state } = useOnScreen<HTMLSpanElement>({ amount: 0.4 });
  const still = useStill();
  const [shown, setShown] = useState(value);
  const done = useRef(false);
  useEffect(() => {
    if (still || !Number.isFinite(value)) { setShown(value); return; }
    if (state !== 'on' || done.current) { if (state === 'idle') setShown(value); return; }
    done.current = true;
    const c = animate(0, value, { duration: ms / 1000, ease: [0.16, 1, 0.3, 1], onUpdate: v => setShown(Math.round(v)) });
    return () => c.stop();
  }, [state, still, value, ms]);
  return { ref, shown, on };
}
export function CountUp({ value, className = '', suffix = '' }: { value: number; className?: string; suffix?: string }) {
  const { ref, shown } = useCount(value);
  return <span ref={ref} className={`num ${className}`}><span aria-hidden="true">{shown}{suffix}</span><span className="sr-only-x">{value}{suffix}</span></span>;
}
