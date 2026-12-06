import { motion } from 'framer-motion';
import { Fig, P, blob, PIN, HEX } from './fig';
import { useStill } from './motion';
import type { Cord, Phase, Role } from './knotModel';

export const K = { x: 280, y: 176 };
const COIN = { x: 280, y: 246, r: 34 };
const DROP = 218; const DROP_COMPACT = 150;
const pegOf = (i: number, n: number) => { const t = n === 1 ? 0.5 : i / (n - 1); return { x: Math.round(90 + t * 380), y: Math.round(78 - 30 * Math.sin(Math.PI * t)) }; };
const cordD = (p: { x: number; y: number }, sag: number) => `M${p.x} ${p.y} Q${Math.round((p.x + K.x) / 2)} ${Math.round((p.y + K.y) / 2 + sag)} ${K.x} ${K.y}`;

export interface SceneProps {
  cords: Cord[]; phase: Phase; scenery?: boolean; focus?: Role | null; onFocus?: (r: Role | null) => void;
  /** true when the coin returns to the hirer (refund) */ refunded?: boolean; shake?: number; label: string;
}

/** One SVG for every Knot view: four cords from four pegs meet at a knot above a coin; a hand waits below. All motion is transform, opacity or path data. */
export function KnotScene({ cords, phase, scenery, focus, onFocus, refunded, shake = 0, label }: SceneProps) {
  const still = useStill();
  const n = cords.length;
  const tr = { duration: still ? 0 : 0.7, ease: [0.65, 0, 0.35, 1] as [number, number, number, number] };
  const allTied = phase.tied.length > 0 && cords.filter(c => !c.grey).every(c => phase.tied.includes(c.role));
  const fell = phase.released && allTied;
  const handY = phase.handUp || fell ? -30 : 0;
  return (
    <Fig viewBox={scenery ? "0 0 560 560" : "0 0 560 490"} label={label} className="h-auto w-full">
      {scenery && (
        <g aria-hidden="true">
          {[[250, 190, 1.5], [196, 150, 4.1], [146, 110, 2.7], [98, 74, 0.6], [56, 44, 3.3]].map(([rx, ry, s], i) => <P key={i} d={blob(462, 372, rx, ry, s, 0.12)} i={i} dim w={1.3} />)}
          {phase.cast && <path d="M108 300 C 190 340, 310 372, 420 346" strokeDasharray="5 8" className="dashflow" stroke="var(--color-muted)" strokeWidth="1.4" />}
          <g><P d={HEX(80, 300, 28)} i={1} /><P d={HEX(80, 300, 12)} i={2} dim /></g>
          {phase.pin && <g className="pop" style={{ ['--i' as string]: 0 }}><ellipse cx="462" cy="376" rx="18" ry="4.5" fill="var(--color-ink)" fillOpacity=".12" stroke="none" /><path d={PIN(462, 374, 1.15)} fill="var(--color-card)" stroke="var(--color-ink)" strokeWidth="2" /><circle cx="462" cy={374 - 50} r="8" fill="var(--color-ink)" stroke="none" /></g>}
          {phase.photo !== 'none' && (
            <g>
              <rect x="22" y="392" width="106" height="80" rx="9" fill="var(--color-card)" stroke="var(--color-ink)" strokeWidth="2" />
              <P d={blob(75, 446, 30, 14, 2.2, 0.15)} i={0} dim w={1.2} />
              <P d="M22 408 v-8 a8 8 0 0 1 8-8 h8 M128 408 v-8 a8 8 0 0 0-8-8 h-8 M22 456 v8 a8 8 0 0 0 8 8 h8 M128 456 v8 a8 8 0 0 1-8 8 h-8" i={1} w={3.2} />
              {phase.photo === 'sealed' && <><P d="M26 396 L124 468 M124 396 L26 468" i={2} hi w={2.4} /><circle cx="75" cy="432" r="9" fill="var(--color-paper)" stroke="var(--color-signal)" strokeWidth="2.4" className="pop" style={{ ['--i' as string]: 3 }} /></>}
            </g>
          )}
        </g>
      )}
      {/* cords */}
      {cords.map((c, i) => {
        const p = pegOf(i, n); const tied = phase.tied.includes(c.role) && !c.grey; const sag = c.grey || refunded ? 70 : tied ? 0 : 52 + (i % 2) * 12;
        const d = cordD(p, sag); const f = focus === c.role;
        return (
          <g key={c.role}>
            {tied && <motion.path d={d} initial={false} animate={{ d }} transition={tr} stroke="var(--color-signal)" strokeOpacity=".22" strokeWidth="9" />}
            <motion.path d={d} initial={false} animate={{ d }} transition={tr} stroke={tied ? 'var(--color-signal)' : c.grey ? 'var(--color-dim)' : 'var(--color-ink)'} strokeOpacity={focus && !f ? 0.35 : c.grey ? 0.9 : tied ? 1 : 0.8} strokeWidth={f ? 3.4 : tied ? 2.6 : 1.8} />
            <circle cx={p.x} cy={p.y} r={f ? 7.5 : 5.5} fill={tied ? 'var(--color-signal)' : 'var(--color-paper)'} stroke={tied ? 'var(--color-signal)' : c.grey ? 'var(--color-dim)' : 'var(--color-ink)'} strokeWidth="2" />
            {onFocus && <path d={cordD(p, 36)} stroke="transparent" strokeWidth="34" fill="none" style={{ cursor: 'pointer', pointerEvents: 'stroke' }} aria-hidden="true" onPointerEnter={() => onFocus(c.role)} onPointerLeave={() => onFocus(null)} onClick={() => onFocus(c.role)} />}
          </g>
        );
      })}
      {/* knot ring: two halves that part when the wage is released */}
      <motion.path d={`M${K.x - 11} ${K.y} a11 11 0 0 1 22 0`} initial={false} animate={{ x: fell ? -16 : 0, y: fell ? -6 : 0, rotate: fell ? -30 : 0 }} transition={tr} stroke="var(--color-ink)" strokeWidth="3" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
      <motion.path d={`M${K.x - 11} ${K.y} a11 11 0 0 0 22 0`} initial={false} animate={{ x: fell ? 16 : 0, y: fell ? -6 : 0, rotate: fell ? 30 : 0 }} transition={tr} stroke="var(--color-ink)" strokeWidth="3" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
      {/* hand: an open palm, fingers up; the coin comes to rest in it */}
      <motion.g initial={false} animate={{ y: handY }} transition={tr}>
        <g transform={`translate(280 ${scenery ? 478 : 410}) scale(.8)`}>
          {[[-54, -62], [-18, -88], [18, -80], [54, -52]].map(([x, top]) => <path key={x} d={`M${x - 17} 6 V${top + 17} A17 17 0 0 1 ${x + 17} ${top + 17} V6`} stroke="var(--color-muted)" strokeWidth="2.2" />)}
          <path d="M-72 6 V44 C-72 84 -40 104 0 104 C40 104 72 84 72 44 V6" strokeWidth="2.6" />
          <path d="M72 50 C96 46 116 20 112 -14 A15 15 0 0 0 84 -6 C82 6 76 16 72 22" stroke="var(--color-muted)" strokeWidth="2.2" />
          <path d="M-34 104 L-40 126 M34 104 L40 126" stroke="var(--color-muted)" strokeWidth="2.2" />
        </g>
      </motion.g>
      {/* coin */}
      <g key={shake} className={shake ? 'shake' : undefined}>
        <motion.g initial={false} animate={refunded ? { x: -190, y: 70 } : { x: 0, y: fell ? (scenery ? DROP : DROP_COMPACT) : 0 }} transition={fell ? { type: 'spring', stiffness: still ? 1000 : 60, damping: 11, mass: 1 } : tr}>
          <line x1={K.x} y1={K.y + 11} x2={COIN.x} y2={COIN.y - COIN.r} stroke="var(--color-ink)" strokeWidth="2" strokeOpacity={fell ? 0 : 1} />
          {allTied && <circle cx={COIN.x} cy={COIN.y} r="52" fill="var(--color-signal)" fillOpacity=".12" stroke="none" />}
          <circle cx={COIN.x} cy={COIN.y} r={COIN.r} fill={phase.locked ? 'var(--color-signal)' : 'var(--color-paper)'} stroke="var(--color-signal)" strokeWidth="2.4" strokeDasharray={phase.locked ? undefined : '4 5'} />
          <circle cx={COIN.x} cy={COIN.y} r="22" stroke="var(--color-paper)" strokeOpacity={phase.locked ? 0.55 : 0} strokeWidth="1.8" />
          <circle cx={COIN.x} cy={COIN.y} r="4" fill="var(--color-paper)" stroke="none" fillOpacity={phase.locked ? 0.7 : 0} />
        </motion.g>
      </g>
    </Fig>
  );
}
