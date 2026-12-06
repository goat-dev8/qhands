import type { Step } from '../lib/types';
import { ms } from '../lib/format';
import { Tag, TxLink } from './ui';
import { plainCopy } from '../lib/copy';

export function StepTimeline({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-0" aria-label="Run steps">
      {steps.map((s, i) => (
        <li key={s.key} data-status={s.status} className="relative flex gap-3 pb-4 last:pb-0">
          {i < steps.length - 1 && <span aria-hidden className="absolute left-3 top-7 h-[calc(100%-1.5rem)] w-px bg-line" />}
          <span aria-hidden className={`z-10 mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${s.status === 'done' ? 'bg-ok text-paper' : s.status === 'failed' ? 'bg-bad text-paper' : s.status === 'running' ? 'border-2 border-signal bg-card' : 'border border-line bg-card text-muted'}`}>
            {s.status === 'done' ? '✓' : s.status === 'failed' ? '✕' : s.status === 'running' ? <span className="size-2.5 animate-pulse rounded-full bg-signal motion-reduce:animate-none" /> : i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className={`font-medium ${s.status === 'pending' ? 'text-muted' : ''}`}>{plainCopy(s.label)}</span>
              {s.elapsedMs !== undefined && <span className="num text-[13px] text-muted">{ms(s.elapsedMs)}</span>}
              {s.status === 'running' && <Tag kind="neutral">running</Tag>}
              {s.tx && <TxLink hash={s.tx.hash} />}
            </div>
            {s.detail && <p className={`mt-0.5 text-sm ${s.status === 'failed' ? 'text-bad-text' : 'text-muted'}`}>{plainCopy(s.detail)}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}
