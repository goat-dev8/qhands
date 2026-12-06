import type { ReactNode } from 'react';
import type { Task } from '../lib/types';
import { TxLink } from './ui';

export const STAGES = [
  { key: 'accepted', label: 'You accepted' },
  { key: 'locked', label: 'Wage locked on chain' },
  { key: 'proof', label: 'Proof sealed and sent' },
  { key: 'approved', label: 'Agent approved' },
  { key: 'paid', label: 'Wage paid to you' },
] as const;

/** Which stage index a task status has reached (the last finished one), -1 if none. */
export function stageOf(status: string): number {
  switch (status) {
    case 'accepted': return 0;
    case 'escrow_funded': return 1;
    case 'proof_submitted': return 2;
    case 'approved': return 3;
    case 'released': return 4;
    default: return -1;
  }
}

/** The single next thing the worker can do, or why there is nothing to do. */
export function nextAction(status: string): { kind: 'accept' | 'sign' | 'capture' | 'wait' | 'done' | 'stop'; text: string } {
  switch (status) {
    case 'posted': return { kind: 'accept', text: 'Accept this task' };
    case 'accepted': return { kind: 'sign', text: 'Signing the escrow with your key…' };
    case 'escrow_funded': return { kind: 'capture', text: 'Wage is locked. Go to the place and capture the proof.' };
    case 'proof_submitted': return { kind: 'wait', text: 'Waiting for the agent to open the proof.' };
    case 'approved': return { kind: 'sign', text: 'Approved. Signing the release with your key…' };
    case 'released': return { kind: 'done', text: 'Paid. The wage is in your account.' };
    case 'rejected': case 'disputed': return { kind: 'stop', text: 'The agent rejected the proof. A dispute is open; the wage stays locked until the arbiter decides.' };
    case 'refunded': return { kind: 'stop', text: 'The wage went back to the agent.' };
    default: return { kind: 'stop', text: `Task is ${status}.` };
  }
}

export function TaskState({ task, action }: { task: Pick<Task, 'status' | 'txs'>; action?: ReactNode }) {
  const at = stageOf(task.status); const next = nextAction(task.status);
  const tx = [null, task.txs.fund, null, null, task.txs.release] as const;
  return (
    <div>
      <ol className="space-y-2" aria-label="Task progress">
        {STAGES.map((s, i) => {
          const state = i <= at ? 'done' : i === at + 1 ? 'next' : 'later';
          return (
            <li key={s.key} data-state={state} className="flex items-center gap-3 text-[15px]">
              <span aria-hidden className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${state === 'done' ? 'bg-ok text-paper' : state === 'next' ? 'border-2 border-signal text-ink' : 'border border-line text-muted'}`}>{state === 'done' ? '✓' : i + 1}</span>
              <span className={state === 'later' ? 'text-muted' : 'font-medium'}>{s.label}</span>
              {state === 'done' && tx[i] && <span className="ml-auto"><TxLink hash={tx[i]!.hash} /></span>}
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-sm text-muted" data-testid="next-text">{next.text}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
