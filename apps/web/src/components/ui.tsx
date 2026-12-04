import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { MOCK } from '../lib/api';
import { EXPLORER_TX, short } from '../lib/format';

export type TagKind = 'live' | 'recorded' | 'team' | 'testnet' | 'dev' | 'pass' | 'fail' | 'neutral';
const TAG: Record<TagKind, string> = {
  live: 'bg-ok-tint text-ok-text', pass: 'bg-ok-tint text-ok-text', fail: 'bg-bad-tint text-bad-text',
  recorded: 'bg-amber-tint text-amber-text', team: 'bg-amber-tint text-amber-text', dev: 'bg-amber-tint text-amber-text',
  testnet: 'bg-ink text-paper', neutral: 'bg-ink-tint text-ink',
};
export function Tag({ kind = 'neutral', children, title }: { kind?: TagKind; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${TAG[kind]}`}>{children}</span>;
}
/** Data read from the API/chain right now. In mock API mode the same data is honestly tagged RECORDED. */
export function Source({ kind = 'live', title }: { kind?: 'live' | 'recorded'; title?: string }) {
  const rec = kind === 'recorded' || MOCK;
  return <Tag kind={rec ? 'recorded' : 'live'} title={title ?? (rec ? (MOCK ? 'Mock API mode: synthetic sample data, not a chain record' : 'Recorded earlier, not read now') : 'Read from the API or a testnet node just now')}>{rec ? 'Sample' : 'Live'}</Tag>;
}
export const TeamDemo = () => <Tag kind="team" title="Run by the Hands team on testnet. Not an outside user.">Team demo</Tag>;

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'ink' | 'quiet' | 'danger'; busy?: boolean };
const BTN = {
  primary: 'bg-signal text-ink hover:brightness-95 border-transparent', ink: 'bg-ink text-paper hover:bg-black border-transparent',
  quiet: 'bg-card text-ink border-control hover:bg-ink-tint', danger: 'bg-bad text-card border-transparent',
};
export function Btn({ tone = 'ink', busy, className = '', children, disabled, ...rest }: BtnProps) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy || undefined}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${BTN[tone]} ${className}`}>
      {busy && <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}{children}
    </button>
  );
}
export const linkBtn = (tone: 'primary' | 'ink' | 'quiet' = 'ink') =>
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-2 text-[15px] font-semibold transition ${BTN[tone]}`;

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-2xl border border-line bg-card p-4 sm:p-5 ${className}`}>{children}</div>;
export const Sk = ({ className = '' }: { className?: string }) => <div aria-hidden className={`skeleton ${className}`} />;
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-display text-xl font-bold">{children}</h2>{aside}</div>;
}
export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return <a className="hash text-[13px] underline decoration-1 underline-offset-2 hover:decoration-2" href={EXPLORER_TX(hash)} target="_blank" rel="noreferrer" aria-label={`${label ?? 'transaction'} ${hash} on the Concordium testnet explorer`}>{label ?? short(hash, 8, 6)}<span aria-hidden> ↗</span></a>;
}
export const Mono = ({ children, className = '' }: { children: ReactNode; className?: string }) => <span className={`hash text-[13px] break-all ${className}`}>{children}</span>;
export function ErrorBox({ children }: { children: ReactNode }) { return <div role="alert" className="rounded-xl border border-bad bg-bad-tint p-3 text-sm text-bad-text">{children}</div>; }
export function Check({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return <li className="flex items-start gap-2 text-sm"><span aria-label={ok ? 'passed' : ok === null ? 'unknown' : 'failed'} className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ok ? 'bg-ok text-ink' : ok === null ? 'bg-ink-tint text-ink' : 'bg-bad text-card'}`}>{ok ? '✓' : ok === null ? '?' : '✕'}</span><span>{children}</span></li>;
}
