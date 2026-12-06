import { useId } from 'react';
import { motion } from 'framer-motion';
import { Fig, blob, PIN } from './fig';
import { useStill } from './motion';
import { ROLE_NAME, type Cord, type Phase, type Role } from './knotModel';

export const K = { x: 280, y: 230 };
const COIN = { x: 280, y: 300, r: 40 };
const REST_Y = 420; // the coin rests in the palm
const DROP = REST_Y - COIN.y;
/** Four anchors like the corners of a frame; the older hirer key hangs at the top. label: where the text sits. */
const ANCHORS = [
  { x: 96, y: 96, side: 'top' as const }, { x: 464, y: 96, side: 'top' as const },
  { x: 56, y: 260, side: 'bl' as const }, { x: 504, y: 260, side: 'br' as const },
];
const HIRER = { x: 280, y: 150 };
const SLOT: Record<string, number> = { worker: 0, workerB: 1, verifierA: 2, verifierB: 3 };
const slack = (p: { x: number; y: number }, bias = 0) => `M${p.x} ${p.y} Q${Math.round((p.x + K.x) / 2 + bias)} ${Math.round((p.y + K.y) / 2 + 46)} ${K.x} ${K.y}`;
/** After release the signed cords let go of the knot and hang from their keys. */
const hung = (p: { x: number; y: number }) => { const e = { x: Math.round(p.x + (K.x - p.x) * 0.5), y: Math.round(p.y + (K.y - p.y) * 0.5 + 44) }; return `M${p.x} ${p.y} Q${Math.round(p.x + (K.x - p.x) * 0.15)} ${Math.round(p.y + (K.y - p.y) * 0.45 + 40)} ${e.x} ${e.y}`; };
const straight = (p: { x: number; y: number }) => `M${p.x} ${p.y} L${K.x} ${K.y}`;

export interface SceneProps {
  cords: Cord[]; phase: Phase; scenery?: boolean; focus?: Role | null; onFocus?: (r: Role | null) => void;
  /** true when the coin goes back to the hirer (refund) */ refunded?: boolean; shake?: number; label: string;
}

const Glyph = ({ role, x, y, c }: { role: Role; x: number; y: number; c: string }) => role === 'workerB' || role === 'worker'
  ? <g transform={`translate(${x} ${y})`} stroke={c} strokeWidth="1.8"><rect x="-4" y="-6.5" width="8" height="13" rx="2" /><path d="M-1.5 4h3" /></g>
  : role === 'hirer' ? <g transform={`translate(${x} ${y})`} stroke={c} strokeWidth="1.8"><circle cx="0" cy="-2" r="3" /><path d="M-5.5 6c.6-3 2.6-4 5.5-4s4.9 1 5.5 4" /></g>
    : <path transform={`translate(${x} ${y})`} d="M0 -6.5 L5.5 -4.3 V0.5 C5.5 3.8 3 5.8 0 7 C-3 5.8 -5.5 3.8 -5.5 0.5 V-4.3 Z" stroke={c} strokeWidth="1.8" />;

/** One SVG for every Knot view. Four labelled keys hold one coin over a waiting hand; when all four have signed, the coin drops into the hand.
 *  The hand uses the geometry of the Lucide "hand-coins" icon (ISC licence, Copyright (c) Lucide Contributors; the paths are inlined, lucide is not a dependency). */
export function KnotScene({ cords, phase, scenery, focus, onFocus, refunded, shake = 0, label }: SceneProps) {
  const still = useStill(); const uid = useId().replace(/:/g, '');
  const tr = { duration: still ? 0 : 0.6, ease: [0.65, 0, 0.35, 1] as [number, number, number, number] };
  const allTied = phase.tied.length > 0 && cords.filter(c => !c.grey).every(c => phase.tied.includes(c.role));
  const fell = phase.released && allTied && !refunded;
  const showKeys = !scenery || phase.locked;
  const locked = phase.locked && !refunded;
  const slotOf = (c: Cord) => SLOT[c.role] ?? 0;
  const bg = scenery ? 'var(--color-paper)' : 'var(--color-card)';
  const anchorOf = (c: Cord) => c.grey ? HIRER : ANCHORS[slotOf(c)];
  const handY = (phase.handUp && !fell ? -12 : 0);
  const dim = (r: Role) => (focus && focus !== r ? 0.35 : 1);
  return (
    <Fig viewBox={scenery ? '0 0 560 520' : '0 30 560 490'} label={label} className="mx-auto block h-auto w-full max-h-[min(560px,62vh)]">
      {scenery && (
        <g aria-hidden="true">
          <defs>
            <radialGradient id={`${uid}g`} cx="300" cy="300" r="250" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#fff" /><stop offset=".6" stopColor="#fff" stopOpacity=".7" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
            <mask id={`${uid}m`}><rect width="560" height="520" fill={`url(#${uid}g)`} /></mask>
          </defs>
          <g mask={`url(#${uid}m)`}><g className="contours" stroke="var(--color-ink)" strokeOpacity=".17" strokeWidth="1.2">
            {[[215, 170, 1.5], [170, 136, 4.1], [126, 102, 2.7], [84, 68, .6], [44, 36, 3.3]].map(([rx, ry, s], i) => <path key={i} d={blob(300, 300, rx, ry, s, 0.1)} />)}
          </g></g>
          <g className="pop" style={{ ['--i' as string]: 0 } as React.CSSProperties}><ellipse cx="430" cy="402" rx="16" ry="4" fill="var(--color-ink)" fillOpacity=".14" stroke="none" /><path d={PIN(430, 400, .9)} fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth="2" /><circle cx="430" cy="360" r="6.5" fill="var(--color-ink)" stroke="none" /></g>
          {phase.photo !== 'none' && (
            <g stroke="var(--color-signal)" strokeWidth="2.2" strokeLinecap="round">
              <motion.g initial={still ? false : { scale: 1.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: still ? 0 : 0.35, ease: [0.16, 1, 0.3, 1] }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
                <path d="M404 352 v-10 h10 M456 352 v-10 h-10 M404 394 v10 h10 M456 394 v10 h-10" />
              </motion.g>
              <motion.g initial={still ? false : { opacity: 0, scale: .4 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: still ? 0 : 0.35, duration: still ? 0 : .3 }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
                <circle cx="388" cy="346" r="11" fill="var(--color-signal)" stroke="none" /><path d="M382.5 346.5 l4 4 l7-8" stroke="var(--color-paper)" strokeWidth="2.4" />
              </motion.g>
            </g>
          )}
        </g>
      )}
      {/* cords and anchors */}
      {showKeys && cords.map(c => {
        const p = anchorOf(c); const tied = phase.tied.includes(c.role) && !c.grey; const f = focus === c.role;
        const d = tied && fell ? hung(p) : tied ? straight(p) : slack(p, c.grey ? 36 : 0);
        const col = tied ? 'var(--color-signal)' : c.grey ? 'var(--color-dim)' : 'var(--color-ink)';
        const gd = !c.grey ? ANCHORS[slotOf(c)].side : 'hirer';
        const sx = p.x; const nm = c.grey ? 'hirer key' : ROLE_NAME[c.role];
        return (
          <g key={c.role} opacity={dim(c.role)} style={{ transition: 'opacity .25s' }}>
            {tied && !fell && <motion.path d={d} initial={false} animate={{ d }} transition={tr} stroke="var(--color-signal)" strokeOpacity=".2" strokeWidth="8" />}
            <motion.path d={d} initial={still || !scenery ? false : { d, pathLength: 0 }} animate={{ d, pathLength: 1 }} transition={{ ...tr, duration: still ? 0 : scenery ? 0.8 : 0.6 }}
              stroke={col} strokeOpacity={tied ? 1 : c.grey ? 0.7 : 0.55} strokeWidth={f ? 3 : tied ? 2.5 : 1.75} strokeDasharray={c.grey ? '2 6' : undefined} />
            {tied && !fell && !still && <motion.circle key={`dot-${c.role}-${tied}`} r="3.5" fill="var(--color-signal)" stroke="none" initial={{ cx: p.x, cy: p.y, opacity: 1 }} animate={{ cx: K.x, cy: K.y, opacity: 0 }} transition={{ duration: 0.6, ease: 'easeIn' }} />}
            <circle cx={p.x} cy={p.y} r="14" fill={tied ? 'var(--color-signal)' : bg} stroke={tied ? 'var(--color-signal)' : col} strokeWidth="2" strokeOpacity={c.grey ? 0.8 : 1} />
            <Glyph role={c.role} x={p.x} y={p.y} c={tied ? 'var(--color-paper)' : col} />
            {c.grey ? (
              <g fill="var(--color-muted)" stroke="none" textAnchor="middle"><text x={sx} y={p.y - 52} fontFamily="var(--font-mono)" fontSize="21">key {c.index}</text><text x={sx} y={p.y - 30} fontFamily="var(--font-sans)" fontSize="21" fontWeight="600">hirer key (older custody)</text></g>
            ) : (
              <g stroke="none" textAnchor={gd === 'bl' ? 'start' : gd === 'br' ? 'end' : 'middle'} style={{ pointerEvents: 'none' }}>
                {(() => { const tx = gd === 'bl' ? 8 : gd === 'br' ? 552 : sx; const y0 = gd === 'top' ? p.y - 44 : p.y + 36;
                  return <><text x={tx} y={y0} fill="var(--color-muted)" fontFamily="var(--font-mono)" fontSize="21">key {c.index}</text><text x={tx} y={y0 + 24} fill={tied ? 'var(--color-signal)' : 'var(--color-ink)'} fontFamily="var(--font-sans)" fontSize="21" fontWeight="600">{nm}{tied ? ' · signed' : ''}</text></>; })()}
              </g>
            )}
            {onFocus && <>
              <path d={slack(p, c.grey ? 36 : 0)} stroke="transparent" strokeWidth="30" fill="none" style={{ cursor: 'pointer', pointerEvents: 'stroke' }} aria-hidden="true" onPointerEnter={() => onFocus(c.role)} onPointerLeave={() => onFocus(null)} onClick={() => onFocus(f ? null : c.role)} />
              <circle cx={p.x} cy={p.y} r="26" fill="transparent" stroke="none" style={{ cursor: 'pointer' }} aria-hidden="true" onPointerEnter={() => onFocus(c.role)} onPointerLeave={() => onFocus(null)} onClick={() => onFocus(f ? null : c.role)} />
            </>}
          </g>
        );
      })}
      {/* the knot: two interlocking loops that part on release */}
      <motion.g initial={false} animate={{ x: fell ? -18 : 0, rotate: fell ? -25 : 0, opacity: fell ? 0.25 : 1 }} transition={tr} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} stroke="var(--color-ink)" strokeWidth="2.5" fill="none">
        <ellipse cx={K.x - 7} cy={K.y} rx="14" ry="10" transform={`rotate(-22 ${K.x - 7} ${K.y})`} />
      </motion.g>
      <motion.g initial={false} animate={{ x: fell ? 18 : 0, rotate: fell ? 25 : 0, opacity: fell ? 0.25 : 1 }} transition={tr} style={{ transformBox: 'fill-box', transformOrigin: 'center' }} fill="none">
        <ellipse cx={K.x + 7} cy={K.y} rx="14" ry="10" transform={`rotate(22 ${K.x + 7} ${K.y})`} stroke={bg} strokeWidth="6" />
        <ellipse cx={K.x + 7} cy={K.y} rx="14" ry="10" transform={`rotate(22 ${K.x + 7} ${K.y})`} stroke="var(--color-ink)" strokeWidth="2.5" />
        {!fell && <path d={`M${K.x - 3} ${K.y - 8.6} A14 10 0 0 1 ${K.x + 6} ${K.y - 6}`} stroke={bg} strokeWidth="6" />}
        {!fell && <path d={`M${K.x - 3} ${K.y - 8.6} A14 10 0 0 1 ${K.x + 6} ${K.y - 6}`} stroke="var(--color-ink)" strokeWidth="2.5" />}
      </motion.g>
      {fell && <line x1={K.x} y1={K.y + 18} x2={K.x} y2={REST_Y - COIN.r - 6} stroke="var(--color-ink)" strokeOpacity=".3" strokeWidth="1.6" strokeDasharray="2 7" />}
      {/* hand: Lucide hand-coins geometry, palm up, scaled 8x */}
      <motion.g initial={false} animate={{ y: handY }} transition={tr}>
        <g transform="translate(184 340) scale(8)" fill={bg} stroke="var(--color-ink)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ vectorEffect: 'non-scaling-stroke' }}>
          <path vectorEffect="non-scaling-stroke" d="M11 15h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 17" />
          <path vectorEffect="non-scaling-stroke" d="m7 21 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9" />
          <path vectorEffect="non-scaling-stroke" fill="none" d="m2 16 6 6" />
        </g>
      </motion.g>
      {/* the coin */}
      <g key={shake} className={shake ? 'shake' : undefined}>
        <motion.g initial={false} animate={{ y: fell ? DROP : 0, opacity: refunded ? 0.55 : 1 }} transition={fell ? { type: 'spring', stiffness: still ? 1000 : 70, damping: 12, mass: 1 } : tr}>
          {allTied && <circle cx={COIN.x} cy={COIN.y} r="64" fill="var(--color-signal)" fillOpacity={fell ? 0.12 : 0.07} stroke="none" />}
          <line x1={K.x} y1={K.y + 18} x2={COIN.x} y2={COIN.y - COIN.r} stroke="var(--color-ink)" strokeWidth="2" strokeOpacity={fell ? 0 : 1} />
          <circle cx={COIN.x} cy={COIN.y} r={COIN.r} fill={locked ? 'var(--color-signal)' : 'none'} stroke="var(--color-signal)" strokeWidth="2.4" strokeDasharray={locked ? undefined : '5 6'} />
          {locked && <>
            <circle cx={COIN.x} cy={COIN.y} r="32" stroke="var(--color-paper)" strokeOpacity=".45" strokeWidth="1.5" />
            <g fill="var(--color-paper)" stroke="none"><circle cx={COIN.x} cy={COIN.y - 10} r="3.5" /><circle cx={COIN.x + 10} cy={COIN.y} r="3.5" /><circle cx={COIN.x} cy={COIN.y + 10} r="3.5" /><circle cx={COIN.x - 10} cy={COIN.y} r="3.5" /></g>
          </>}
        </motion.g>
      </g>
    </Fig>
  );
}
