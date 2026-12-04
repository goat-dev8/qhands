import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { MOCK } from '../lib/api';
import { EXPLORER_TX, short } from '../lib/format';

export type TagKind = 'live' | 'recorded' | 'team' | 'testnet' | 'dev' | 'pass' | 'fail' | 'neutral';
const TAG: Record<TagKind, string> = {
  live: 'bg-ok-tint text-ok-text border-ok/40', pass: 'bg-ok-tint text-ok-text border-ok/40', fail: 'bg-bad-tint text-bad-text border-bad/50',
  recorded: 'bg-amber-tint text-amber-text border-amber-text/40', team: 'bg-amber-tint text-amber-text border-amber-text/40', dev: 'bg-amber-tint text-amber-text border-amber-text/40',
  testnet: 'bg-transparent text-ink border-line', neutral: 'bg-ink-tint text-ink border-line',
};
export function Tag({ kind = 'neutral', children, title }: { kind?: TagKind; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12.5px] font-semibold whitespace-nowrap ${TAG[kind]}`}>{(kind === 'live' || kind === 'pass') && <span aria-hidden className="size-1.5 rounded-full bg-current" />}{children}</span>;
}
/** Data read from the API/chain right now. In mock API mode the same data is honestly tagged RECORDED. */
export function Source({ kind = 'live', title }: { kind?: 'live' | 'recorded'; title?: string }) {
  const rec = kind === 'recorded' || MOCK;
  return <Tag kind={rec ? 'recorded' : 'live'} title={title ?? (rec ? (MOCK ? 'Mock API mode: synthetic sample data, not a chain record' : 'Recorded earlier, not read now') : 'Read from the API or a testnet node just now')}>{rec ? (MOCK ? 'Sample' : 'Recorded') : 'Live'}</Tag>;
}
export const TeamDemo = () => <Tag kind="team" title="Run by the Hands team on testnet. Not an outside user.">Team demo</Tag>;

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'ink' | 'quiet' | 'danger'; busy?: boolean };
const BTN = {
  primary: 'bg-signal text-paper hover:brightness-105 border-signal', ink: 'bg-ink text-paper hover:bg-white border-ink',
  quiet: 'bg-transparent text-ink border-line hover:border-control hover:bg-raise', danger: 'bg-bad text-paper border-bad',
};
export function Btn({ tone = 'ink', busy, className = '', children, disabled, ...rest }: BtnProps) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-[1.5px] px-5 py-2 text-[15.5px] font-semibold transition-[background-color,border-color,filter] duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${BTN[tone]} ${className}`}>
      {busy && <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}{children}
    </button>
  );
}
export const linkBtn = (tone: 'primary' | 'ink' | 'quiet' = 'ink') =>
  `inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-[1.5px] px-5 py-2 text-[15.5px] font-semibold no-underline transition-[background-color,border-color,filter] duration-150 ${BTN[tone]}`;

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-2xl border border-line bg-card p-4 sm:p-5 ${className}`}>{children}</div>;
export const Sk = ({ className = '' }: { className?: string }) => <div aria-hidden className={`skeleton ${className}`} />;
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="headline text-2xl">{children}</h2>{aside}</div>;
}
export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return <a className="hash text-[13px] underline decoration-1 underline-offset-2 hover:decoration-2" href={EXPLORER_TX(hash)} target="_blank" rel="noreferrer" aria-label={`${label ?? 'transaction'} ${hash} on the Concordium testnet explorer`}>{label ?? short(hash, 8, 6)}<span aria-hidden> ↗</span></a>;
}
export const Mono = ({ children, className = '' }: { children: ReactNode; className?: string }) => <span className={`hash text-[13px] break-all ${className}`}>{children}</span>;
export function ErrorBox({ children }: { children: ReactNode }) { return <div role="alert" className="rounded-xl border border-bad bg-bad-tint p-3 text-sm text-bad-text">{children}</div>; }
export function Check({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return <li className="flex items-start gap-2 text-sm"><span aria-label={ok ? 'passed' : ok === null ? 'unknown' : 'failed'} className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ok ? 'bg-ok text-paper' : ok === null ? 'bg-raise text-ink' : 'bg-bad text-paper'}`}>{ok ? '✓' : ok === null ? '?' : '✕'}</span><span>{children}</span></li>;
}

/** Split-flap counter: digits sit on flaps, separators stay small. The full value is the accessible name. */
export function Flap({ value, acc, className = '', label, testId }: { value: string | number; acc?: boolean; className?: string; label?: string; testId?: string }) {
  const v = String(value);
  return (
    <span className={`flap ${acc ? 'acc' : ''} ${className}`} role="img" aria-label={label ?? v} data-testid={testId}>
      {[...v].map((ch, i) => /[0-9A-Za-z?]/.test(ch) ? <b key={i} aria-hidden>{ch}</b> : <i key={i} aria-hidden>{ch}</i>)}
    </span>
  );
}
/** One big counter with a plain caption under it. */
export function Stat({ value, caption, acc, label }: { value: string | number; caption: ReactNode; acc?: boolean; label?: string }) {
  return <div className="min-w-0"><Flap value={value} acc={acc} label={label} className="text-[34px] sm:text-[44px]" /><p className="mt-2 max-w-[26ch] text-[14.5px] text-muted">{caption}</p></div>;
}
/** A row of stats split by hairlines (2 per row on phones). */
export function StatRow({ children, n }: { children: ReactNode; n: number }) {
  return <div className="stats" style={{ ['--n' as string]: n }}>{children}</div>;
}
/** Page header: big Archivo headline, one lead line, optional actions on the right. */
export function PageHead({ title, lead, aside }: { title: ReactNode; lead?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0"><h1 className="headline text-[44px] sm:text-[64px] lg:text-[76px]">{title}</h1>{lead && <div className="mt-3 max-w-[60ch] text-[17.5px] text-muted">{lead}</div>}</div>
      {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
    </div>
  );
}
