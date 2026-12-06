import type { AttackCase } from '../lib/types';
import type { RunState } from './AttackList';

const ROLES_V1 = [['agent', 'Agent', 'key 0'], ['worker', 'Worker', 'key 1'], ['verifierA', 'Verifier A', 'key 2'], ['verifierB', 'Verifier B', 'key 3']] as const;
const ROLES_V2 = [...ROLES_V1, ['workerB', 'Worker B', 'key 4']] as const;
/** custody v3: no hirer key; contiguous indexes 0 to 3 */
const ROLES_V3 = [['worker', 'Worker', 'key 0'], ['workerB', 'Worker B', 'key 1'], ['verifierA', 'Verifier A', 'key 2'], ['verifierB', 'Verifier B', 'key 3']] as const;

/** Every single key (diagonal) and every pair (upper triangle) as one grid. A refused try is struck through; anything that moved the wage would light up red. */
export function KeyGrid({ cases, states, run, version = 1 }: { cases: AttackCase[]; states: Record<string, RunState>; run: (id: string) => void; version?: 1 | 2 | 3 }) {
  const ROLES = version === 3 ? ROLES_V3 : version === 2 ? ROLES_V2 : ROLES_V1; const prefix = version === 3 ? 'v3-' : version === 2 ? 'v2-' : '';
  const ids = new Set(cases.map(c => c.id));
  const cell = (i: number, j: number) => {
    if (j < i) return <div key={`${i}${j}`} aria-hidden />;
    const id = version === 3 ? (i === j ? `v3-${ROLES[i][0]}` : `v3-${ROLES[i][0]}-${ROLES[j][0]}`) : i === j ? `${prefix}single-${ROLES[i][0]}` : `${prefix}pair-${ROLES[i][0]}-${ROLES[j][0]}`;
    if (!ids.has(id)) return <div key={id} aria-hidden className="rounded-xl border border-dashed border-line" />;
    const st = states[id] ?? { status: 'idle' };
    const done = st.status === 'done' ? st.result : null;
    const name = i === j ? `${ROLES[i][1]} key alone` : `${ROLES[i][1]} + ${ROLES[j][1]}`;
    const cls = done ? (done.pass ? 'border-line bg-card text-bad-text' : 'border-bad bg-bad text-paper') : st.status === 'running' ? 'border-signal bg-raise text-ink' : st.status === 'error' ? 'border-bad text-bad-text' : 'border-line bg-raise text-muted hover:border-control hover:text-ink';
    return (
      <button key={id} type="button" onClick={() => run(id)} disabled={st.status === 'running'}
        aria-label={`${name}: ${done ? (done.pass ? 'refused by the node, as expected' : 'UNEXPECTED, check the result') : st.status === 'running' ? 'checking' : 'not checked yet, run this check'}`}
        className={`relative grid min-h-16 place-items-center overflow-hidden rounded-xl border-[1.5px] px-1 text-center font-mono text-[13px] font-semibold transition-[border-color,color] sm:min-h-20 sm:text-[13px] ${cls}`}>
        {done?.pass && <span aria-hidden className="absolute inset-x-[-10%] top-1/2 h-[2.5px] -rotate-[24deg] bg-bad" />}
        <span className="relative">{i === j ? `${i}` : `${i}+${j}`}<span className="block font-sans text-[13px] font-semibold">{done ? (done.pass ? <>refused<br />0 moved</> : 'MOVED?') : st.status === 'running' ? 'checking' : <span aria-hidden className="inline-block size-1.5 rounded-full bg-dim" />}</span></span>
      </button>
    );
  };
  const triple = (omit: number) => {
    const idx = ROLES.map((_, k) => k).filter(k => k !== omit); const id = 'v3-' + idx.map(k => ROLES[k][0]).join('-');
    if (!ids.has(id)) return <div key={id} aria-hidden className="rounded-xl border border-dashed border-line" />;
    const st = states[id] ?? { status: 'idle' }; const done = st.status === 'done' ? st.result : null;
    const name = idx.map(k => ROLES[k][1]).join(' + ');
    const cls = done ? (done.pass ? 'border-line bg-card text-bad-text' : 'border-bad bg-bad text-paper') : st.status === 'running' ? 'border-signal bg-raise text-ink' : st.status === 'error' ? 'border-bad text-bad-text' : 'border-line bg-raise text-muted hover:border-control hover:text-ink';
    return (
      <button key={id} type="button" onClick={() => run(id)} disabled={st.status === 'running'}
        aria-label={`${name}: ${done ? (done.pass ? 'refused by the node, as expected' : 'UNEXPECTED, check the result') : st.status === 'running' ? 'checking' : 'not checked yet, run this check'}`}
        className={`relative grid min-h-16 place-items-center overflow-hidden rounded-xl border-[1.5px] px-1 text-center font-mono text-[13px] font-semibold transition-[border-color,color] sm:min-h-20 sm:text-[13px] ${cls}`}>
        {done?.pass && <span aria-hidden className="absolute inset-x-[-10%] top-1/2 h-[2.5px] -rotate-[24deg] bg-bad" />}
        <span className="relative">{idx.join('+')}<span className="block font-sans text-[13px] font-semibold">{done ? (done.pass ? <>refused<br />0 moved</> : 'MOVED?') : st.status === 'running' ? 'checking' : `all but ${ROLES[omit][1]}`}</span></span>
      </button>
    );
  };
  return (
    <div>
      <div className={`grid ${version === 2 ? 'grid-cols-[minmax(64px,auto)_repeat(5,minmax(0,1fr))]' : 'grid-cols-[minmax(64px,auto)_repeat(4,minmax(0,1fr))]'} gap-1.5 sm:gap-2`}>
        <div />{ROLES.map(([, n, k]) => <div key={n} className="pb-1 text-center text-[13px] leading-tight text-muted"><span className="block font-semibold text-ink">{n}</span>{k}</div>)}
        {ROLES.map(([, n, k], i) => [<div key={`l${i}`} className="flex flex-col justify-center pr-1 text-[13px] leading-tight text-muted"><span className="font-semibold text-ink">{n}</span>{k}</div>, ...ROLES.map((_, j) => cell(i, j))])}
      </div>
      {version === 3 && <div className="mt-3"><p className="mb-1.5 text-[13px] font-semibold text-ink">Any three of the four keys</p><div className="grid grid-cols-4 gap-1.5 sm:gap-2">{ROLES.map((_, k) => triple(k))}</div></div>}
      <p className="mt-3 text-[13.5px] text-muted">Diagonal: one key alone. Above it: every pair. Tap a cell to ask the node.{version === 3 ? ' All four signatures are needed, so any set of three or fewer is short. There is no hirer key on this escrow at all.' : version === 2 ? ' Four signatures are needed, so any set of three or fewer is short.' : ''}</p>
    </div>
  );
}
