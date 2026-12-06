import { useEffect, useState } from 'react';
import { KnotScene } from './KnotScene';
import { knotCords, subsetCaseId, ROLE_NAME, scenePhase, type Role } from './knotModel';
import { Btn, TxLink } from '../components/ui';
import { api, plain } from '../lib/api';
import { AttackResultSchema, type AttackResult } from '../lib/types';
import { utcShort } from '../components/AttackScore';
import { useHeroTask } from './live';

const KEYS: [number, Role][] = [[0, 'worker'], [1, 'workerB'], [2, 'verifierA'], [3, 'verifierB']];
type Out = { kind: 'idle' } | { kind: 'asking' } | { kind: 'refused'; r: AttackResult } | { kind: 'unexpected'; r: AttackResult } | { kind: 'error'; msg: string } | { kind: 'release' };

/** "Break it yourself": pick which of the four keys sign, then ask the real node to move the wage. A subset is a node dry run; all four is the release path and is never dry-run. */
export function KeyPanel({ className = '' }: { className?: string }) {
  const [sel, setSel] = useState<Role[]>(['worker', 'workerB']);
  const [out, setOut] = useState<Out>({ kind: 'idle' }); const [shake, setShake] = useState(0);
  const hero = useHeroTask(); const rel = hero.data?.task.txs.release?.hash;
  useEffect(() => { setOut(o => (o.kind === 'asking' ? o : { kind: 'idle' })); }, [sel]);
  const cords = knotCords({ custody: 3, tied: sel, state: 'waiting' });
  const all = sel.length === 4; const id = subsetCaseId(sel);
  const base = scenePhase(0, cords.map(c => c.role));
  const phase = { ...base, pin: false, cast: false, locked: true, tied: sel, handUp: out.kind === 'release', released: out.kind === 'release', photo: 'none' as const };
  const toggle = (r: Role) => setSel(s => (s.includes(r) ? s.filter(x => x !== r) : [...s, r]));
  const press = async () => {
    if (all) { setOut({ kind: 'release' }); return; }
    if (!id) return;
    setOut({ kind: 'asking' });
    try {
      const r = await api(`/demo/attack/${id}`, AttackResultSchema, { method: 'POST' });
      if (r.pass && !r.movedFunds) { setOut({ kind: 'refused', r }); setShake(n => n + 1); } else setOut({ kind: 'unexpected', r });
    } catch (e) { setOut({ kind: 'error', msg: plain(e) }); }
  };
  return (
    <div className={`grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-10 ${className}`}>
      <div className="mx-auto w-full max-w-[460px] lg:order-2">
        <KnotScene cords={cords} phase={phase} shake={shake} label={`Choose keys: ${sel.length} of 4 cords pulled tight`} />
      </div>
      <div className="lg:order-1">
        <p className="font-display text-[22px] font-bold leading-tight">Pick the keys that sign.</p>
        <ul className="mt-3 grid grid-cols-2 gap-2" aria-label="Keys that sign">
          {KEYS.map(([i, r]) => (
            <li key={r}><button type="button" aria-pressed={sel.includes(r)} onClick={() => toggle(r)} className={`flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 text-left transition-[border-color,background-color] ${sel.includes(r) ? 'border-signal bg-raise' : 'border-line hover:border-control'}`}>
              <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${sel.includes(r) ? 'border-signal bg-signal' : 'border-ink'}`}>{sel.includes(r) && <svg width="11" height="11" viewBox="0 0 16 16"><path d="M3 8.5l3.2 3.2L13 4.6" fill="none" stroke="var(--color-paper)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>
              <span className="leading-tight"><span className="num block text-[13px] text-muted">key {i}</span><span className="text-[15px] font-semibold">{ROLE_NAME[r]}</span></span>
            </button></li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Btn tone="primary" onClick={() => void press()} busy={out.kind === 'asking'} disabled={sel.length === 0} data-testid="try-move">{all ? 'Release with all four' : 'Try to move the wage'}</Btn>
          <span className="text-[14.5px] text-muted">{sel.length} of 4 keys</span>
        </div>
        <div className="mt-4 min-h-[5.5rem]" role="status" aria-live="polite" data-testid="try-result">
          {out.kind === 'asking' && <p className="text-muted">Asking the Concordium node. A sleeping server can take about a minute.</p>}
          {out.kind === 'refused' && (
            <div>
              <p className="font-display text-[26px] font-extrabold leading-tight text-bad-text" data-testid="refused">Refused by the node. 0 moved.</p>
              <p className="mt-1 text-[14.5px] text-muted">Dry run, no funds can move. <span className="num">{out.r.ms} ms</span>, checked {utcShort(out.r.at)}.</p>
              <details className="mt-1 text-[14.5px] text-muted"><summary className="min-h-9 cursor-pointer font-semibold text-ink">Node answer</summary><p className="hash mt-1 break-words text-[13px]">{out.r.verdictText}</p></details>
            </div>
          )}
          {out.kind === 'unexpected' && <p role="alert" className="font-display text-[22px] font-extrabold text-bad-text">Unexpected result. Open the attack page and read the record.</p>}
          {out.kind === 'error' && <p role="alert" className="text-bad-text">Could not ask the node: {out.msg}. Nothing was checked; this is not a pass.</p>}
          {out.kind === 'release' && (
            <div>
              <p className="font-display text-[24px] font-extrabold leading-tight text-ok-text">This is the release path.</p>
              <p className="mt-1 text-[15px] text-muted">All four sign, after the contract records its decision. We never dry-run it. {rel ? <>A real release: <TxLink hash={rel} label="release tx" /></> : 'The newest real release loads here.'}</p>
            </div>
          )}
          {out.kind === 'idle' && <p className="text-[15px] text-muted">{all ? 'All four keys: that is the release path.' : sel.length === 0 ? 'Pick at least one key.' : 'Fewer than four keys cannot move the wage. Ask the node to prove it.'}</p>}
        </div>
      </div>
    </div>
  );
}
