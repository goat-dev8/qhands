import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';

/**
 * The proof artifact: four key strands hang over the wage. The contract's decision is a gate; only after it opens can the worker and
 * verifiers A and B pass and tie three Borromean rings (the three hold together, no two are linked: no single key and no pair moves
 * the wage). The agent strand is refused. Stage 4 drops the anchor onto the chain.
 * stage 0 idle, 1 wage locked (gate closed), 2 decided (gate open), 3 co-signed (rings tied, wage released), 4 anchored.
 */
export type RingsStage = 0 | 1 | 2 | 3 | 4;
const XS = [64, 168, 272, 376];
const GATE = 196, CX = 262, CY = 336, R = 46, D = 28;
const C = [-90, 30, 150].map(a => [CX + D * Math.cos((a * Math.PI) / 180), CY + D * Math.sin((a * Math.PI) / 180)] as const);
const RING_CLS = ['var(--color-signal)', 'var(--color-ink)', 'var(--color-ink)'];
const arcD = (i: number, a0: number, a1: number) => {
  const p = (a: number) => [C[i][0] + R * Math.cos((a * Math.PI) / 180), C[i][1] + R * Math.sin((a * Math.PI) / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1); return `M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1}`;
};
// strands below the gate end where they enter their ring
const below = (i: 1 | 2 | 3) => { const [tx, ty] = C[i - 1]; const x = XS[i]; return `M${x} ${GATE + 8} C${x} ${GATE + 70}, ${tx + (i - 2) * 14} ${ty - R - 70}, ${tx + (i - 2) * 8} ${ty - R + 6}`; };

/** v2: custody v2 escrow (5 keys, threshold 4): the worker holds keys 1 and 4, so the worker strand stands for two keys. Default true (new tasks). */
export function RingsArt({ stage, anchorLabel, wageLabel, decidedLabel, v2 = true, v3 = false }: { stage: RingsStage; anchorLabel?: string; wageLabel?: string; decidedLabel?: string; v2?: boolean; /** custody v3 (no hirer key; worker keys 0 + 1, verifiers 2 and 3). Takes precedence over v2. */ v3?: boolean }) {
  const reduce = useReducedMotion();
  const t = (delay = 0, duration = 0.7) => (reduce ? { duration: 0 } : { duration, delay, ease: [0.16, 1, 0.3, 1] as const });
  const draw = (on: boolean, delay = 0, duration = 0.7) => ({ initial: false as const, animate: { pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }, transition: t(on ? delay : 0, duration) });
  const fade = (on: boolean, delay = 0) => ({ initial: false as const, animate: { opacity: on ? 1 : 0 }, transition: t(on ? delay : 0, 0.5) });
  const sw = (i: number) => (i === 1 ? 5 : 3.5);
  const col = ['var(--color-dim)', 'var(--color-signal)', 'var(--color-ink)', 'var(--color-ink)'];
  const names = v3 ? [['hirer', 'no key here'], ['worker', 'keys 0 + 1'], ['verifier A', 'key 2'], ['verifier B', 'key 3']] : [['agent', 'key 0'], ['worker', v2 ? 'keys 1 + 4' : 'key 1'], ['verifier A', 'key 2'], ['verifier B', 'key 3']];
  return (
    <svg viewBox="0 0 440 600" className="block h-auto w-full overflow-visible" role="img"
      aria-label={`Quorum rings, stage ${stage} of 4: ${['waiting', 'wage locked, the contract has not decided yet', 'the contract decided; the worker passes the gate', v3 ? 'verifier A and B co-signed with both worker keys; the wage is released; the hirer has no key on this escrow' : v2 ? 'verifier A and B co-signed with both worker keys; the wage is released; the team keys alone are refused' : 'verifier A and B co-signed with the worker; the wage is released; the agent key alone or in any pair is refused', 'the receipt hash is anchored on chain'][stage]}`}>
      <defs><style>{'.rt{font-family:var(--font-mono);font-size:13px;paint-order:stroke;stroke:var(--color-paper);stroke-width:6px;stroke-linejoin:round}'}</style></defs>
      {names.map(([n, k], i) => <g key={n}><text x={XS[i]} y={18} textAnchor="middle" className="rt" fill={i === 1 ? 'var(--color-signal)' : i === 0 ? 'var(--color-muted)' : 'var(--color-ink)'}>{n}</text><text x={XS[i]} y={36} textAnchor="middle" className="rt" fill="var(--color-dim)">{k}</text></g>)}
      {/* strands above the gate: they always hang there, brighter once the wage is locked */}
      {XS.map((x, i) => <motion.path key={x} d={`M${x} 50 L${x} ${GATE - 6}`} stroke={col[i]} strokeWidth={sw(i)} strokeLinecap="round" fill="none" initial={false} animate={{ opacity: stage >= 1 ? 1 : 0.35 }} transition={t(i * 0.08, 0.5)} />)}
      {/* the gate: the contract records its decision first */}
      <rect x={20} y={GATE - 3} width={92} height={6} rx={3} fill="var(--color-ink)" />
      <motion.rect x={124} y={GATE - 3} width={296} height={6} rx={3} fill="var(--color-ink)" initial={false} animate={{ y: stage >= 2 ? GATE - 22 : GATE - 3, opacity: stage >= 2 ? 0.28 : 1 }} transition={t(0, 0.6)} />
      <text x={20} y={GATE - 16} className="rt" fill="var(--color-ink)">{stage >= 2 ? 'qhands_policy decided: approved' : 'qhands_policy: not decided yet'}</text>
      {decidedLabel && <motion.text x={20} y={GATE + 24} className="rt" fill="var(--color-muted)" {...fade(stage >= 2, 0.2)}>{decidedLabel}</motion.text>}
      {/* agent strand: blocked */}
      <motion.path d={`M${XS[0]} ${GATE + 34} L${XS[0]} ${CY - 22}`} stroke="var(--color-dim)" strokeWidth={2} strokeDasharray="4 7" fill="none" {...draw(stage >= 3, 0.1, 0.5)} />
      <motion.g {...fade(stage >= 3, 0.5)}>
        <circle cx={XS[0]} cy={CY} r={14} fill="none" stroke="var(--color-bad)" strokeWidth={2.5} /><path d={`M${XS[0] - 10} ${CY + 10} L${XS[0] + 10} ${CY - 10}`} stroke="var(--color-bad)" strokeWidth={2.5} />
        <text x={20} y={CY + 42} className="rt" fill="var(--color-bad-text)">{v3 ? 'the hirer has' : 'agent alone,'}</text>
        <text x={20} y={CY + 60} className="rt" fill="var(--color-bad-text)">{v3 ? 'no key here' : 'or in any pair:'}</text>
        <text x={20} y={CY + 78} className="rt" fill="var(--color-bad-text)">refused</text>
      </motion.g>
      {/* worker passes first, then both verifiers */}
      <motion.path d={below(1)} stroke={col[1]} strokeWidth={sw(1)} strokeLinecap="round" fill="none" {...draw(stage >= 2, 0.25)} />
      <motion.path d={below(2)} stroke={col[2]} strokeWidth={sw(2)} strokeLinecap="round" fill="none" {...draw(stage >= 3, 0)} />
      <motion.path d={below(3)} stroke={col[3]} strokeWidth={sw(3)} strokeLinecap="round" fill="none" {...draw(stage >= 3, 0.12)} />
      {/* Borromean rings: over/under drawn with a ground-coloured gap */}
      <motion.g {...fade(stage >= 3, 0.35)}>
        {[0, 1, 2].map(i => <g key={i}><circle cx={C[i][0]} cy={C[i][1]} r={R} fill="none" stroke="var(--color-paper)" strokeWidth={12} /><motion.circle cx={C[i][0]} cy={C[i][1]} r={R} fill="none" stroke={RING_CLS[i]} strokeWidth={i === 0 ? 5 : 4} {...draw(stage >= 3, 0.4 + i * 0.15, 0.8)} /></g>)}
        {[[0, 100, 160], [1, 220, 280]].map(([i, a, b]) => <g key={i}><path d={arcD(i, a, b)} fill="none" stroke="var(--color-paper)" strokeWidth={12} /><path d={arcD(i, a, b)} fill="none" stroke={RING_CLS[i]} strokeWidth={i === 0 ? 5 : 4} /></g>)}
      </motion.g>
      {/* the release text exists in the page only after a real release (never hidden-but-present for unfinished tasks) */}
      {stage >= 3 ? (
        <motion.g {...fade(true, 0.9)}>
          <text x={CX + R + 26} y={CY + 62} fill="var(--color-ink)" style={{ font: '800 30px var(--font-display)', letterSpacing: '-0.02em' }}>{wageLabel ?? '1.0'}</text>
          <text x={CX + R + 26} y={CY + 84} className="rt" fill="var(--color-muted)">EUDemo released</text>
          <text x={CX + R + 26} y={CY + 102} className="rt" fill="var(--color-muted)">{v3 ? 'keys 0 + 1 + 2 + 3' : v2 ? 'keys 1 + 2 + 3 + 4' : 'keys 1 + 2 + 3'}</text>
        </motion.g>
      ) : stage >= 1 ? (
        <g data-testid="rings-not-released">
          <text x={CX + R + 26} y={CY + 62} fill="var(--color-ink)" style={{ font: '800 22px var(--font-display)', letterSpacing: '-0.02em' }}>{wageLabel ?? ''} locked</text>
          <text x={CX + R + 26} y={CY + 84} className="rt" fill="var(--color-muted)">not released yet</text>
          <text x={CX + R + 26} y={CY + 102} className="rt" fill="var(--color-muted)">{stage >= 2 ? 'waiting for the co-signatures' : 'the contract has not approved'}</text>
        </g>
      ) : null}
      {/* anchor drops onto the chain */}
      <motion.path d={`M${CX} ${CY + R + D - 4} L${CX} 500`} stroke="var(--color-ok)" strokeWidth={2.5} strokeDasharray="2 7" strokeLinecap="round" fill="none" {...draw(stage >= 4, 0, 0.6)} />
      <motion.g initial={false} animate={{ opacity: stage >= 4 ? 1 : 0, y: stage >= 4 || reduce ? 0 : -40 }} transition={t(stage >= 4 ? 0.45 : 0, 0.6)}>
        <rect x={CX - 96} y={500} width={192} height={38} rx={10} fill="var(--color-ok)" />
        <text x={CX} y={524} textAnchor="middle" fill="var(--color-paper)" style={{ font: '600 14px var(--font-mono)' }}>{anchorLabel ?? 'HND1 anchor'}</text>
      </motion.g>
      <motion.g {...fade(stage >= 4, 0.8)}>
        <path d="M20 566 H420" stroke="var(--color-line)" strokeWidth={1.5} />
        <text x={20} y={590} className="rt" fill="var(--color-ok-text)">Concordium testnet: anchor equals the proof hash</text>
      </motion.g>
    </svg>
  );
}

export interface RingsFields { task?: string; agent?: string; worker?: string; escrow?: string; word?: string | null; verdict?: string | null; decided?: string | null; wage?: string; ed25519?: boolean | null; mldsa65?: boolean | null; anchor?: string | null; anchorMatches?: boolean | null }
const ok = (v: boolean | null | undefined, yes: string, no: string) => (v === true ? <span className="text-ok-text">✓ {yes}</span> : v === false ? <span className="text-bad-text">✕ {no}</span> : <span className="text-muted">not yet</span>);

/** The same facts as plain, copyable text next to the drawing. */
export function RingsFacts({ f }: { f: RingsFields }) {
  const row = (k: string, v: ReactNode) => <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 border-t border-line py-2 first:border-t-0"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-all font-mono text-[13.5px]">{v ?? <span className="text-muted">not yet</span>}</dd></div>;
  return (
    <dl className="text-[14.5px]">
      {row('task', f.task)}{row('agent', f.agent)}{row('worker', f.worker)}{row('escrow', f.escrow)}{row('word', f.word ? <span className="text-signal">{f.word}</span> : null)}
      {row('verdict', f.verdict)}{row('decided', f.decided)}{row('wage', f.wage)}
      {row('Ed25519', ok(f.ed25519, 'valid', 'INVALID'))}{row('ML-DSA-65', ok(f.mldsa65, 'valid', 'INVALID'))}
      {row('anchor', f.anchor ? <>{f.anchor} {f.anchorMatches === true ? <span className="text-ok-text">✓ equals the chain</span> : f.anchorMatches === false ? <span className="text-bad-text">✕ differs from the chain</span> : null}</> : null)}
    </dl>
  );
}
