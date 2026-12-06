import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '../components/Logo';
import { ENFORCEMENT, ENFORCEMENT_NOTE, ENFORCEMENT_V2, ENFORCEMENT_NOTE_V2, CUSTODY_LIMIT_V3 } from '../lib/copy';
import { ROLE_NAME, ROLE_HOLDER } from './knotModel';

/** A native fold: long text lives here, never in the page body. */
export function Fold({ title, children, defaultOpen = false, className = '' }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string }) {
  return (
    <details open={defaultOpen} className={`group rounded-2xl border border-line bg-card ${className}`}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 font-semibold [&::-webkit-details-marker]:hidden">
        <span>{title}</span><span aria-hidden className="grid size-7 place-items-center rounded-full border border-line text-muted transition-transform group-open:rotate-45">+</span>
      </summary>
      <div className="border-t border-line px-4 py-4 text-[15.5px] leading-relaxed text-muted [&_p+p]:mt-3 [&_strong]:text-ink">{children}</div>
    </details>
  );
}

/** Three short facts with icons: the custody v3 promise at a glance. */
export function ThreeFacts() {
  const f: [string, string, string][] = [['lock', 'Needs all 4', 'Four keys must sign. Three are not enough.'], ['nohirer', 'No hirer key', 'The hiring agent holds no key on the escrow.'], ['undo', 'Refund pre-signed', 'The worker pre-signs the one refund at accept.']];
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {f.map(([ic, t, d]) => <li key={t} className="flex gap-3 rounded-2xl border border-line bg-card p-4"><span className="grid size-10 shrink-0 place-items-center rounded-full border border-line text-signal"><Icon name={ic} size={22} /></span><span><span className="block font-display text-[18px] font-bold leading-tight">{t}</span><span className="mt-1 block text-[15px] text-muted">{d}</span></span></li>)}
    </ul>
  );
}

/** The four keys of a custody v3 escrow, one row each, with who holds it. */
export function KeyTable() {
  const rows: [number, 'worker' | 'workerB' | 'verifierA' | 'verifierB'][] = [[0, 'worker'], [1, 'workerB'], [2, 'verifierA'], [3, 'verifierB']];
  return (
    <table className="w-full text-left text-[15px]"><caption className="sr-only">The four keys of a custody v3 escrow</caption>
      <thead className="sr-only"><tr><th>Key</th><th>Role</th><th>Held by</th></tr></thead>
      <tbody>{rows.map(([i, r]) => <tr key={r} className="border-t border-line first:border-t-0 align-top"><td className="num w-[4.5rem] py-2.5 pr-3 text-muted">key {i}</td><td className="w-[10rem] py-2.5 pr-3 font-semibold">{ROLE_NAME[r]}</td><td className="py-2.5 text-muted max-sm:hidden">{ROLE_HOLDER[r]}</td></tr>)}</tbody>
    </table>
  );
}

/** "What is real, what is test": the full approved wording, verbatim, inside one fold. */
export function RealVsTest({ v3 = true, title = 'What is real, what is test', children }: { v3?: boolean; title?: string; children?: ReactNode }) {
  return (
    <Fold title={title}>
      <p>{v3 ? ENFORCEMENT : ENFORCEMENT_V2}</p>
      <p>{v3 ? ENFORCEMENT_NOTE : ENFORCEMENT_NOTE_V2}</p>
      {v3 && <p>{CUSTODY_LIMIT_V3}</p>}
      <p>Everything runs on the Concordium <strong>testnet</strong>. EUDemo is a test token. Accounts marked <strong>TEAM DEMO</strong> are run by the team. No outside users yet.</p>{children}
    </Fold>
  );
}

/** Tabs for detail: one panel at a time, arrow keys move between tabs. */
export function Tabs({ tabs, label, initial = 0 }: { tabs: { id: string; label: string; body: ReactNode }[]; label: string; initial?: number }) {
  const [i, setI] = useState(initial);
  const key = (e: KeyboardEvent<HTMLButtonElement>) => { if (e.key === 'ArrowRight') setI(x => (x + 1) % tabs.length); else if (e.key === 'ArrowLeft') setI(x => (x - 1 + tabs.length) % tabs.length); };
  return (
    <div>
      <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
        {tabs.map((t, k) => <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={k === i} aria-controls={`panel-${t.id}`} tabIndex={k === i ? 0 : -1} onKeyDown={key} onClick={() => setI(k)} className={`relative min-h-12 shrink-0 px-4 font-semibold transition-colors ${k === i ? 'text-ink' : 'text-muted hover:text-ink'}`}>{t.label}{k === i && <span aria-hidden className="absolute inset-x-3 bottom-[-1px] h-[3px] rounded-full bg-signal" />}</button>)}
      </div>
      <div role="tabpanel" id={`panel-${tabs[i].id}`} aria-labelledby={`tab-${tabs[i].id}`} className="pt-5">{tabs[i].body}</div>
    </div>
  );
}
