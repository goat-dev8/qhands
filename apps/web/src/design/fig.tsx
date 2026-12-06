import { createContext, useContext, type CSSProperties, type ReactNode } from 'react';
import { useOnScreen } from './motion';

const Ix = createContext(0);
/** A figure frame: draws its paths in when it scrolls into view; the rest pose is the finished drawing. */
export function Fig({ children, viewBox = '0 0 240 180', label, className = '' }: { children: ReactNode; viewBox?: string; label: string; className?: string }) {
  const { ref, state } = useOnScreen<SVGSVGElement>();
  return (
    <svg ref={ref} viewBox={viewBox} role="img" aria-label={label} className={`fig ${className}`} data-draw={state === 'pre' ? 'pre' : state === 'on' ? 'on' : 'rest'} fill="none" stroke="var(--color-ink)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <Ix.Provider value={0}>{children}</Ix.Provider>
    </svg>
  );
}
/** A drawn stroke. `i` staggers the draw order. */
export function P({ d, i = 0, hi, dim, w, dash }: { d: string; i?: number; hi?: boolean; dim?: boolean; w?: number; dash?: string }) {
  useContext(Ix);
  return <path d={d} pathLength={1} className={`dp ${dash ? 'dashflow' : ''}`} style={{ ['--i' as string]: i } as CSSProperties} stroke={hi ? 'var(--color-signal)' : dim ? 'var(--color-dim)' : undefined} strokeWidth={w} strokeDasharray={dash} />;
}
/** A closed wobbly contour line around (cx, cy). Deterministic. */
export function blob(cx: number, cy: number, rx: number, ry: number, seed = 1, wob = 0.14): string {
  const n = 9, pts: [number, number][] = [];
  for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; const r = 1 + wob * Math.sin(a * 3 + seed) + wob * 0.6 * Math.cos(a * 2 + seed * 1.7); pts.push([cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a)]); }
  const f = (v: number) => v.toFixed(1); let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let k = 0; k < n; k++) {
    const p0 = pts[(k - 1 + n) % n], p1 = pts[k], p2 = pts[(k + 1) % n], p3 = pts[(k + 2) % n];
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + 'Z';
}
export const PIN = (x: number, y: number, s = 1) => `M${x} ${y} C${x - 14 * s} ${y - 22 * s} ${x - 22 * s} ${y - 30 * s} ${x - 22 * s} ${y - 44 * s} A${22 * s} ${22 * s} 0 0 1 ${x + 22 * s} ${y - 44 * s} C${x + 22 * s} ${y - 30 * s} ${x + 14 * s} ${y - 22 * s} ${x} ${y}Z`;
export const HEX = (x: number, y: number, r: number) => `M${x} ${y - r} L${x + r * 0.87} ${y - r / 2} L${x + r * 0.87} ${y + r / 2} L${x} ${y + r} L${x - r * 0.87} ${y + r / 2} L${x - r * 0.87} ${y - r / 2}Z`;
