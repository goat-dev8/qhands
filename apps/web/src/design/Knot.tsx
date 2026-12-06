import { useEffect, useMemo, useState } from 'react';
import { KnotScene } from './KnotScene';
import { knotCords, scenePhase, ROLE_NAME, ROLE_HOLDER, type Cord, type KnotInput, type KnotState, type Role } from './knotModel';
import { useIsoLayoutEffect, useOnScreen, useStill } from './motion';
import { TxLink } from '../components/ui';

/** Labels outside the drawing: one chip per cord. Tap or hover a chip (or a cord) to see who holds it and whether it has signed. */
export function KnotLegend({ cords, focus, onFocus, tiedNow, note }: { cords: Cord[]; focus: Role | null; onFocus: (r: Role | null) => void; tiedNow: Role[]; note?: string }) {
  const f = cords.find(c => c.role === focus);
  return (
    <div className="mt-3">
      <ul className={`grid gap-2 ${cords.length === 5 ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-4'}`} aria-label="The cords and who holds them">
        {cords.map(c => {
          const tied = tiedNow.includes(c.role);
          return (
            <li key={c.role}>
              <button type="button" onClick={() => onFocus(focus === c.role ? null : c.role)} onPointerEnter={e => { if (e.pointerType === 'mouse') onFocus(c.role); }} onPointerLeave={e => { if (e.pointerType === 'mouse') onFocus(null); }} aria-pressed={focus === c.role}
                className={`flex min-h-12 w-full items-center gap-2.5 rounded-xl border px-3 py-1.5 text-left transition-[border-color,background-color] ${focus === c.role ? 'border-signal bg-raise' : 'border-line hover:border-control'}`}>
                <span aria-hidden className={`size-3 shrink-0 rounded-full border-2 ${tied ? 'border-signal bg-signal' : c.grey ? 'border-dim' : 'border-ink'}`} />
                <span className="min-w-0 leading-tight"><span className="num block text-[13px] text-muted">key {c.index}</span><span className="block text-[14.5px] font-semibold">{c.grey ? 'Hirer key' : ROLE_NAME[c.role]}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 min-h-[2.75rem] text-[14.5px] text-muted" aria-live="polite">
        {f ? <><strong className="text-ink">Key {f.index}, {f.grey ? 'hirer key (older custody)' : ROLE_NAME[f.role]}.</strong> {ROLE_HOLDER[f.role]} {f.grey ? 'It is not part of the release.' : tiedNow.includes(f.role) ? 'Signed.' : 'Not signed yet.'}</> : (note ?? 'Tap a cord to see who holds it.')}
      </p>
    </div>
  );
}

/** Tied roles revealed one at a time, so a release reads as "tie, tie, tie, tie, drop". Static first render shows the finished state. */
export function useStaggered(target: Role[], wantRelease: boolean, replay: number, active = true) {
  const still = useStill();
  const [n, setN] = useState(target.length); const [fell, setFell] = useState(wantRelease);
  const key = target.join(',');
  useIsoLayoutEffect(() => { if (!still) { setN(0); setFell(false); } }, [replay, still]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (still) { setN(target.length); setFell(wantRelease); return; }
    if (!active) return;
    if (n > target.length) { setN(target.length); return; }
    if (n < target.length) { const t = setTimeout(() => setN(n + 1), n === 0 ? 350 : 520); return () => clearTimeout(t); }
    if (wantRelease && !fell) { const t = setTimeout(() => setFell(true), 650); return () => clearTimeout(t); }
    if (!wantRelease && fell) setFell(false);
  }, [n, key, wantRelease, fell, still, active]); // eslint-disable-line react-hooks/exhaustive-deps
  return { shown: target.slice(0, n), fell };
}

/** One line: who holds the focused key and whether it has signed. */
export function FocusLine({ cords, focus, tiedNow }: { cords: Cord[]; focus: Role | null; tiedNow: Role[] }) {
  const f = cords.find(c => c.role === focus); if (!f) return null;
  return <p className="mt-1 text-[14.5px] text-muted" aria-live="polite"><strong className="text-ink">Key {f.index}, {f.grey ? 'hirer key (older custody)' : ROLE_NAME[f.role]}.</strong> {ROLE_HOLDER[f.role]} {f.grey ? 'Not part of the release.' : tiedNow.includes(f.role) ? 'Signed.' : 'Not signed yet.'}</p>;
}

export interface KnotProps extends KnotInput {
  state?: KnotState; releaseTx?: string | null; replay?: number; scenery?: boolean; legend?: boolean; className?: string; caption?: string; shake?: number;
  /** names the cords that are tied right now (spec: tied) */ tied?: Role[];
}
/** The Quorum Knot: four cords, one coin, one hand. Driven by real state: a task's signer set, a live job, or a chosen set of keys. */
export function Knot({ state = 'waiting', releaseTx, replay = 0, scenery, legend = false, className = '', caption, shake, ...input }: KnotProps) {
  const cords = useMemo(() => knotCords({ ...input, state }), [JSON.stringify(input), state]); // eslint-disable-line react-hooks/exhaustive-deps
  const target = cords.filter(c => c.tied).map(c => c.role);
  const wantRelease = state === 'released' && cords.filter(c => !c.grey).every(c => c.tied) && cords.some(c => !c.grey);
  const { ref, on } = useOnScreen<HTMLDivElement>();
  const { shown, fell } = useStaggered(target, wantRelease, replay, on);
  const [focus, setFocus] = useState<Role | null>(null);
  const base = scenePhase(4, cords.map(c => c.role));
  const phase = { ...base, tied: shown, released: fell, pin: !!scenery, cast: !!scenery, locked: true, handUp: shown.length > 0 || fell, photo: (scenery && shown.length > 0 ? 'sealed' : 'none') as 'sealed' | 'none' };
  const label = `Quorum Knot: ${target.length} of ${cords.filter(c => !c.grey).length} cords tied${wantRelease ? ', the wage released' : state === 'refunded' ? ', the wage returned to the hirer' : ''}`;
  return (
    <div ref={ref} className={className}>
      <KnotScene cords={cords} phase={phase} scenery={scenery} focus={focus} onFocus={setFocus} refunded={state === 'refunded'} shake={shake} label={label} />
      {legend ? <KnotLegend cords={cords} focus={focus} onFocus={setFocus} tiedNow={shown} note={caption} /> : focus && <FocusLine cords={cords} focus={focus} tiedNow={shown} />}
      {releaseTx && <p className={`mt-1 flex flex-wrap items-center gap-2 text-[14.5px] transition-opacity duration-700 ${fell ? 'opacity-100' : 'opacity-0'}`} aria-hidden={!fell}><span className="text-muted">Release transaction</span><TxLink hash={releaseTx} /></p>}
    </div>
  );
}
