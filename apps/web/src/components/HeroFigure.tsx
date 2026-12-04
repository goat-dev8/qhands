import { useCallback, useEffect, useRef, useState, type PointerEvent as RPE } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';

/**
 * The QHands story in one hairline figure. Five beats:
 * 0 an agent with no hands, 1 it hires a verified human, 2 the wage is held by four keys,
 * 3 the contract decides first, 4 three keys tie the knot and the wage lands on the human.
 * Pointer x over the figure picks the beat (static bands, so the hit area never moves);
 * the agent's key can be pulled on its own and springs back, refused.
 */
export const BEATS = [
  'An AI agent can read the web. It has no hands.',
  'It hires a verified human, and you see who is behind it.',
  'The wage is locked first, held by four keys. The agent holds one.',
  'The contract decides on chain; our verifiers co-sign only after, until Protocol-Level Locks.',
  'Three keys tie the knot. The wage lands on the human.',
] as const;
const REFUSED = 'Agent key alone: refused. One key, or any pair, moves nothing.';
const SHORT = ['No hands', 'Hires a human', 'Four keys', 'Contract decides', 'Wage lands'];

const KX = [228, 276, 324, 372], KY = 70; // key knobs: agent, worker, verifier A, verifier B
const COIN = { x: 300, y: 244 }, HAND = { x: 446, y: 334 };
const GATE = { x0: 204, x1: 396, y: 162 };
const S = { line: 'var(--color-line)', dim: 'var(--color-dim)', ink: 'var(--color-ink)', hi: 'var(--color-signal)', paper: 'var(--color-paper)' };

function strand(i: number, beat: number) {
  const kx = KX[i];
  if (beat >= 4 && i > 0) { // into the knot around the coin
    const a = [-90, 30, 150][i - 1] * Math.PI / 180, cx = COIN.x + 14 * Math.cos(a), cy = COIN.y - 6 + 14 * Math.sin(a);
    return `M${kx} ${KY + 9} C${kx} ${KY + 70}, ${cx} ${cy - 90}, ${cx} ${cy - 25}`;
  }
  if (beat >= 3 && i === 0) return `M${kx} ${KY + 9} C${kx} ${KY + 50}, ${kx - 22} ${KY + 70}, ${kx - 30} ${KY + 92}`; // slack: no say in the release
  const ex = COIN.x + (i - 1.5) * 12;
  return `M${kx} ${KY + 9} C${kx} ${KY + 60}, ${ex} ${COIN.y - 110}, ${ex} ${COIN.y - 8}`;
}

export function HeroFigure({ className = '' }: { className?: string }) {
  const reduce = useReducedMotion();
  const [beat, setBeat] = useState(reduce ? 4 : 0);
  const [refused, setRefused] = useState(false);
  const idleUntil = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const kx = useMotionValue(0), ky = useMotionValue(0);
  const bm = useMotionValue(beat);
  useEffect(() => { bm.set(beat); }, [beat, bm]);
  const d0 = useTransform([kx, ky, bm], ([x, y, b]: number[]) => {
    const sx = KX[0] + x, sy = KY + 9 + y;
    return b >= 3 ? `M${sx} ${sy} C${sx} ${sy + 40}, ${KX[0] - 22} ${KY + 70}, ${KX[0] - 30} ${KY + 92}` : `M${sx} ${sy} C${sx} ${sy + 50}, ${COIN.x - 18} ${COIN.y - 110}, ${COIN.x - 18} ${COIN.y - 8}`;
  });

  // The figure plays its lap until someone touches it, and again after a quiet spell.
  useEffect(() => {
    if (reduce) return;
    const id = setInterval(() => { if (Date.now() > idleUntil.current) setBeat(b => (b + 1) % 5); }, 2600);
    return () => clearInterval(id);
  }, [reduce]);
  const hold = () => { idleUntil.current = Date.now() + 7000; };
  const pick = useCallback((e: RPE<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' && e.buttons === 0) return;
    const r = box.current?.getBoundingClientRect(); if (!r) return;
    const f = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
    hold(); setBeat(Math.floor(f * 5));
  }, []);
  const refuse = () => {
    hold(); setRefused(true); if (beat < 2) setBeat(2);
    window.setTimeout(() => setRefused(false), 2400);
  };
  const tug = () => { refuse(); if (!reduce) { animate(ky, [0, 26, -6, 0], { duration: 0.7 }); animate(kx, [0, -10, 4, 0], { duration: 0.7 }); } };

  const T = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 170, damping: 22 };
  const on = (b: number) => beat >= b;
  const read = refused ? REFUSED : BEATS[beat];
  const coin = beat >= 4 ? { x: HAND.x - COIN.x, y: HAND.y - COIN.y, opacity: 1 } : beat >= 2 ? { x: 0, y: 0, opacity: 1 } : { x: 110 - COIN.x, y: 128 - COIN.y, opacity: 0 };

  return (
    <figure className={`select-none ${className}`} aria-label="How QHands works, in one figure">
      <div ref={box} className="relative aspect-[530/436] w-full touch-pan-y" onPointerMove={pick} onPointerDown={pick}>
        <svg viewBox="44 22 530 436" className="absolute inset-0 h-full w-full overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={read}>
          {/* ground: the real world */}
          <path d="M120 392 L340 330 L564 392 L340 454" stroke={S.line} strokeWidth={1.2} />
          {[0.25, 0.5, 0.75].map(t => <path key={t} d={`M${120 + 220 * t} ${392 - 62 * t} L${340 + 224 * t} ${454 - 62 * t}`} stroke={S.line} strokeWidth={0.8} strokeDasharray="2 6" />)}

          {/* the agent: a box that thinks, arms that end in nothing */}
          <g stroke={beat === 0 ? S.hi : S.ink} strokeWidth={1.4} style={{ transition: 'stroke .3s' }}>
            <path d="M110 46 L148 68 L110 90 L72 68 Z" />
            <path d="M72 68 L72 118 L110 140 L148 118 L148 68 M110 90 L110 140" />
            <path d="M80 86 L102 99 L102 120 L80 107 Z" strokeWidth={1} />
            <circle cx={88} cy={101} r={1.6} fill="currentColor" /><circle cx={95} cy={105} r={1.6} fill="currentColor" />
          </g>
          <motion.path d="M148 104 C162 110, 166 120, 170 132" stroke={beat === 0 ? S.hi : S.ink} strokeWidth={1.4} animate={reduce ? {} : beat === 0 ? { rotate: [0, 8, 0] } : { rotate: 0 }} transition={{ duration: 1.3, repeat: beat === 0 ? Infinity : 0 }} style={{ originX: 0, originY: 0 }} />
          <path d="M72 104 C60 112, 56 122, 54 132" stroke={S.ink} strokeWidth={1.4} />
          <circle cx={170} cy={134} r={2.4} stroke={S.dim} strokeWidth={1} /><circle cx={54} cy={134} r={2.4} stroke={S.dim} strokeWidth={1} />

          {/* the reach: from the agent to a person in the world */}
          <motion.path d="M176 140 C250 190, 360 210, 440 262" stroke={beat === 1 ? S.hi : S.dim} strokeWidth={1.2} strokeDasharray="3 7"
            initial={false} animate={{ pathLength: on(1) ? 1 : 0.32, opacity: beat === 1 ? 1 : on(2) ? 0.35 : 0.7 }} transition={T} />

          {/* the human */}
          <g stroke={on(1) ? S.ink : S.dim} strokeWidth={1.4} style={{ transition: 'stroke .3s' }}>
            <circle cx={476} cy={282} r={12} />
            <rect x={463} y={298} width={26} height={52} rx={11} />
            <path d="M470 350 L466 392 M482 350 L486 392" />
            <path d="M465 310 C454 318, 450 326, 447 334" />
            <path d="M488 310 C498 316, 502 322, 504 330" /><rect x={499} y={322} width={11} height={18} rx={2.5} transform="rotate(-12 504 331)" />
          </g>
          <motion.g initial={false} animate={{ opacity: on(1) ? 1 : 0, scale: on(1) ? 1 : 0.6 }} transition={T} style={{ originX: 0.5, originY: 0.5 }}>
            <circle cx={476} cy={258} r={7} stroke={beat === 1 ? S.hi : S.ink} strokeWidth={1.3} />
            <path d="M472.5 258 L475.2 260.8 L480 255.6" stroke={beat === 1 ? S.hi : S.ink} strokeWidth={1.3} />
          </motion.g>

          {/* the contract: a gate the wage hangs under */}
          <motion.g initial={false} animate={{ rotate: on(3) ? -58 : 0 }} transition={T} style={{ originX: 0, originY: 0.5 }}>
            <rect x={GATE.x0} y={GATE.y - 5} width={GATE.x1 - GATE.x0} height={10} rx={5} stroke={beat === 3 ? S.hi : on(2) ? S.ink : S.line} strokeWidth={1.4} style={{ transition: 'stroke .3s' }} />
          </motion.g>
          <circle cx={GATE.x0} cy={GATE.y} r={3.2} stroke={S.ink} strokeWidth={1.2} />

          {/* four keys and their strands */}
          {[1, 2, 3].map(i => (
            <motion.path key={i} initial={false} animate={{ d: strand(i, beat), pathLength: on(2) ? 1 : 0, opacity: on(2) ? 1 : 0 }} transition={T}
              stroke={beat === 4 && i === 1 ? S.hi : S.ink} strokeWidth={i === 1 ? 1.8 : 1.3} />
          ))}
          <motion.path d={d0} initial={false} animate={{ pathLength: on(2) ? 1 : 0, opacity: on(2) ? 1 : 0 }} transition={T} stroke={refused ? 'var(--color-bad)' : S.dim} strokeWidth={1.3} strokeDasharray={on(3) ? '3 5' : undefined} />
          {KX.map((x, i) => i > 0 && <g key={i} stroke={on(2) ? (i === 1 ? S.hi : S.ink) : S.line} strokeWidth={1.4} style={{ transition: 'stroke .3s' }}><circle cx={x} cy={KY} r={9} /><path d={`M${x} ${KY - 9} L${x} ${KY - 20} M${x} ${KY - 16} L${x + 5} ${KY - 16}`} /></g>)}
          {/* the agent's key: pull it on its own */}
          <motion.g style={{ x: kx, y: ky, cursor: 'grab' }} drag dragSnapToOrigin dragElastic={0.18} dragConstraints={{ left: -40, right: 40, top: -10, bottom: 60 }} dragTransition={{ bounceStiffness: 420, bounceDamping: 14 }}
            onPointerDown={e => e.stopPropagation()} onDragStart={refuse} role="button" tabIndex={0} aria-label="Pull the agent's key on its own"
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tug(); } }} className="outline-none focus-visible:[&>circle:first-child]:stroke-signal">
            <circle cx={KX[0]} cy={KY} r={20} fill="transparent" stroke="none" />
            <circle cx={KX[0]} cy={KY} r={9} stroke={refused ? 'var(--color-bad)' : S.dim} strokeWidth={1.4} />
            <path d={`M${KX[0]} ${KY - 9} L${KX[0]} ${KY - 20} M${KX[0]} ${KY - 16} L${KX[0] + 5} ${KY - 16}`} stroke={refused ? 'var(--color-bad)' : S.dim} strokeWidth={1.4} />
          </motion.g>

          {/* the knot: three rings, tied only after the decision */}
          {[-90, 30, 150].map((a, j) => { const r = a * Math.PI / 180; return (
            <motion.circle key={a} cx={COIN.x + 14 * Math.cos(r)} cy={COIN.y - 6 + 14 * Math.sin(r)} r={22} initial={false}
              animate={{ opacity: on(4) ? 1 : 0, scale: on(4) ? 1 : 1.6 }} transition={reduce ? { duration: 0 } : { ...T, delay: on(4) ? j * 0.06 : 0 }}
              stroke={j === 0 ? S.hi : S.ink} strokeWidth={1.4} style={{ originX: 0.5, originY: 0.5 }} />); })}

          {/* the wage */}
          <motion.g initial={false} animate={coin} transition={reduce ? { duration: 0 } : { ...T, delay: beat >= 4 ? 0.45 : 0 }}>
            <ellipse cx={COIN.x} cy={COIN.y + 6} rx={20} ry={8} stroke={S.ink} strokeWidth={1.2} fill={S.paper} />
            <ellipse cx={COIN.x} cy={COIN.y} rx={20} ry={8} stroke={beat === 2 || beat === 4 ? S.hi : S.ink} strokeWidth={1.5} fill={S.paper} />
            <path d={`M${COIN.x - 20} ${COIN.y} L${COIN.x - 20} ${COIN.y + 6} M${COIN.x + 20} ${COIN.y} L${COIN.x + 20} ${COIN.y + 6}`} stroke={S.ink} strokeWidth={1.2} />
          </motion.g>
        </svg>
      </div>
      <figcaption className="mt-3 grid gap-3">
        <p aria-live="polite" className={`min-h-[3em] font-mono text-[14px] leading-snug sm:text-[15px] ${refused ? 'text-bad-text' : 'text-ink'}`}>{read}</p>
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Story steps">
          {SHORT.map((s, i) => (
            <button key={s} type="button" onClick={() => { hold(); setRefused(false); setBeat(i); }} aria-pressed={beat === i}
              className={`group grid min-h-11 content-start gap-1.5 pt-1 text-left text-[12px] leading-tight focus-visible:outline-2 focus-visible:outline-signal ${beat === i ? 'text-ink' : 'text-dim hover:text-muted'}`}>
              <span className={`block h-[3px] rounded-full transition-[background-color] duration-300 ${beat >= i ? 'bg-signal' : 'bg-line'}`} />
              <span className="max-sm:sr-only">{s}</span>
            </button>
          ))}
        </div>
        <p className="text-[13px] text-dim">Drag the grey key, the agent's, on its own.</p>
      </figcaption>
    </figure>
  );
}
