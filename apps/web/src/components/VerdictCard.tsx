import { Tag, Mono } from './ui';
import type { VerdictT } from '../lib/funnel';

const WORD: Record<VerdictT['verdict'], { cls: string; text: string }> = {
  PAY: { cls: 'bg-ok text-paper', text: 'PAY' }, HOLD: { cls: 'bg-amber-text text-paper', text: 'HOLD' }, BLOCK: { cls: 'bg-bad text-paper', text: 'BLOCK' },
};
const ST: Record<string, { kind: 'pass' | 'fail' | 'recorded' | 'neutral'; text: string }> = {
  pass: { kind: 'pass', text: 'passed' }, fail: { kind: 'fail', text: 'failed' }, warn: { kind: 'recorded', text: 'warning' }, not_checked: { kind: 'recorded', text: 'not checked' }, not_applicable: { kind: 'neutral', text: 'n/a here' },
};

export function VerdictCard({ v }: { v: VerdictT }) {
  const w = WORD[v.verdict];
  return (
    <div className="space-y-4" data-testid="verdict-card">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-xl px-5 py-2 font-display text-[40px] font-extrabold leading-none ${w.cls}`} data-testid="verdict-word">{w.text}</span>
        <div className="min-w-0 text-[14.5px] text-muted">
          <div>{v.subject.kind === 'task' ? <>Task <Mono>{v.subject.taskId}</Mono>, agent {v.subject.agentToken}</> : <>Agent {v.subject.agentToken} (<Mono>{v.subject.badgeAddress}</Mono>)</>}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{v.labels.map(l => <Tag key={l} kind={/TEAM|team/.test(l) ? 'team' : 'testnet'}>{l}</Tag>)}</div>
        </div>
      </div>
      <ul className="space-y-2">
        {v.checks.map(c => (
          <li key={c.id} className="rounded-xl border border-line bg-card p-3" data-testid={`check-${c.id}`}>
            <div className="flex flex-wrap items-center gap-2"><Tag kind={ST[c.status].kind}>{ST[c.status].text}</Tag><span className="font-semibold">{c.title}</span></div>
            <p className="mt-1 text-[14.5px] text-muted">{c.detail}</p>
            <p className="mt-1 text-[12.5px] text-dim">Source: {c.source}{c.link && <> · <a className="underline" href={c.link.url} target="_blank" rel="noreferrer">{c.link.label} ↗</a></>}</p>
          </li>
        ))}
      </ul>
      <div className="rounded-xl border border-line p-3 text-[14.5px]">
        <p className="font-semibold">Coverage</p>
        <p className="mt-1 text-muted">Checked: {v.coverage.checked.length ? v.coverage.checked.join(', ') : 'nothing'}.</p>
        <p className="text-muted">Not checked: {v.coverage.not_checked.length ? v.coverage.not_checked.map(n => `${n.id} (${n.reason})`).join('; ') : 'none, every applicable check ran'}.</p>
        <p className="text-muted">Not applicable here: {v.coverage.not_applicable.length ? v.coverage.not_applicable.map(n => n.id).join(', ') : 'none'}.</p>
        <p className="mt-1 text-dim">{v.coverage.outOfScope.join(' ')}</p>
      </div>
      <p className="text-[14.5px]"><strong>Why:</strong> {v.reasons.join(' | ')}</p>
      <p className="text-[12.5px] text-dim">Read {new Date(v.at).toUTCString()}. Fails closed: a check that could not run is never a pass.</p>
    </div>
  );
}
