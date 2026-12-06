import { Fig, P, blob, PIN, HEX } from './fig';

const Contours = ({ cx = 170, cy = 120 }: { cx?: number; cy?: number }) => <>{[[56, 30, 1.1], [38, 20, 2.4], [22, 12, 3.8]].map(([rx, ry, s], i) => <P key={i} d={blob(cx, cy, rx, ry, s)} i={i} dim w={1.2} />)}</>;
const Agent = ({ x = 44, y = 46 }: { x?: number; y?: number }) => <><P d={HEX(x, y, 20)} i={1} /><P d={HEX(x, y, 9)} i={2} dim /></>;
const Coin = ({ x, y, r = 17, fill = true }: { x: number; y: number; r?: number; fill?: boolean }) => <><circle cx={x} cy={y} r={r} fill={fill ? 'var(--color-signal)' : 'none'} stroke="var(--color-signal)" strokeWidth="2" className="pop" /><circle cx={x} cy={y} r={r * 0.62} stroke="var(--color-paper)" strokeOpacity=".55" strokeWidth="1.4" /></>;
const HandLine = ({ x = 120, y = 160, i = 3 }: { x?: number; y?: number; i?: number }) => <><P d={`M${x - 52} ${y - 2} C${x - 46} ${y + 20} ${x + 46} ${y + 20} ${x + 52} ${y - 2}`} i={i} /><P d={`M${x - 52} ${y - 2} C${x - 20} ${y - 12} ${x + 20} ${y - 12} ${x + 52} ${y - 2}`} i={i} dim /><P d={`M${x + 52} ${y - 2} C${x + 66} ${y - 6} ${x + 70} ${y - 22} ${x + 64} ${y - 32}`} i={i + 1} /></>;

/** Ask: an agent node casts a line to a pin on contours. */
export const FigAsk = () => (
  <Fig label="An agent node casts a line to a pin on contour lines">
    <Contours cx={172} cy={128} /><Agent />
    <path d="M62 60 C100 70 130 110 160 96" strokeDasharray="4 6" className="dashflow" stroke="var(--color-muted)" />
    <g className="pop" style={{ ['--i' as string]: 3 }}><path d={PIN(172, 130, 0.9)} fill="var(--color-card)" strokeWidth="1.8" /><circle cx="172" cy="92" r="6" fill="var(--color-ink)" stroke="none" /></g>
  </Fig>
);
/** Lock: a coin hung by four slack cords. */
export const FigLock = () => (
  <Fig label="A coin hung by four slack cords">
    {[[40, 26, 46], [92, 16, 20], [148, 16, -20], [200, 26, -46]].map(([x, y, s], i) => <P key={i} d={`M${x} ${y} Q${(x + 120) / 2 + s / 4} ${(y + 82) / 2 + 40} 120 82`} i={i} />)}
    {[40, 92, 148, 200].map((x, i) => <circle key={i} cx={x} cy={i % 3 === 0 ? 26 : 16} r="4" fill="var(--color-paper)" />)}
    <circle cx="120" cy="82" r="7" fill="var(--color-paper)" /><P d="M120 89 V104" i={4} /><Coin x={120} y={124} r={22} />
  </Fig>
);
/** Accept: a hand takes one cord. */
export const FigAccept = () => (
  <Fig label="A hand takes one cord">
    {[[40, 22, 40], [92, 12, 14], [148, 12, -14], [200, 22, -40]].map(([x, y, s], i) => <P key={i} d={`M${x} ${y} Q${(x + 120) / 2 + s / 4} ${(y + 74) / 2 + (i === 1 ? 0 : 34)} 120 74`} i={i} hi={i === 1} w={i === 1 ? 2.6 : undefined} />)}
    <circle cx="120" cy="74" r="7" fill="var(--color-paper)" /><P d="M120 81 V96" i={4} /><circle cx="120" cy="116" r="20" stroke="var(--color-signal)" strokeWidth="2" strokeOpacity=".5" />
    <HandLine x={96} y={150} />
  </Fig>
);
/** Seal: a camera frame with a knotted cord seal over the photo. */
export const FigSeal = () => (
  <Fig label="A camera frame with a knotted cord seal over the photo">
    <rect x="54" y="36" width="132" height="98" rx="10" fill="var(--color-card)" />
    <P d="M54 56 v-10 a10 10 0 0 1 10 -10 h10 M186 56 v-10 a10 10 0 0 0 -10 -10 h-10 M54 114 v10 a10 10 0 0 0 10 10 h10 M186 114 v10 a10 10 0 0 1 -10 10 h-10" w={3.2} />
    <P d={blob(120, 108, 46, 16, 2.1, 0.16)} i={1} dim w={1.2} /><P d={PIN(120, 106, 0.55)} i={2} />
    <P d="M58 40 L182 130 M182 40 L58 130" i={3} hi w={2.2} /><circle cx="120" cy="85" r="10" fill="var(--color-paper)" stroke="var(--color-signal)" strokeWidth="2.4" className="pop" style={{ ['--i' as string]: 4 }} />
  </Fig>
);
/** Release: four cords tight, the coin in the hand. */
export const FigRelease = () => (
  <Fig label="Four cords pulled tight and the coin resting in an open hand">
    {[40, 92, 148, 200].map((x, i) => <P key={i} d={`M${x} ${i % 3 === 0 ? 24 : 14} L120 64`} i={i} hi w={2.2} />)}
    <P d="M110 64 a10 10 0 0 1 -8 -4 M130 64 a10 10 0 0 0 8 -4" i={4} />
    <Coin x={120} y={128} r={22} /><HandLine x={120} y={164} i={4} />
  </Fig>
);
/** Refund: cords loose, the coin returns to the agent. */
export const FigRefund = () => (
  <Fig label="Loose cords and the coin travelling back to the agent">
    {[[110, 26, 50], [150, 20, 24], [190, 20, -6], [226, 26, -34]].map(([x, y, s], i) => <P key={i} d={`M${x} ${y} Q${(x + 168) / 2} ${(y + 66) / 2 + s} 168 66`} i={i} dim />)}
    <Agent x={44} y={52} /><path d="M160 130 C120 150 80 120 62 78" strokeDasharray="4 6" className="dashflow" stroke="var(--color-muted)" />
    <Coin x={112} y={136} r={16} /><HandLine x={176} y={156} i={3} />
  </Fig>
);
export const FIGURES = { ask: FigAsk, lock: FigLock, accept: FigAccept, seal: FigSeal, release: FigRelease, refund: FigRefund } as const;

/** The contour field behind the hero: slow drift, decorative. */
export function ContourField({ className = '' }: { className?: string }) {
  return (
    <svg className={`contours ${className}`} viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="none" stroke="var(--color-ink)" strokeOpacity=".07" strokeWidth="1.4">
      {Array.from({ length: 11 }, (_, i) => <path key={i} d={blob(820, 380, 90 + i * 62, 50 + i * 40, 1 + i * 0.35, 0.1 + i * 0.006)} />)}
      {Array.from({ length: 5 }, (_, i) => <path key={'l' + i} d={blob(180, 560, 50 + i * 70, 30 + i * 44, 4 + i * 0.5, 0.14)} />)}
    </svg>
  );
}
