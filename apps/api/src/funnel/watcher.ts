import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The watcher: every EUDemo outflow of an escrow account must be backed by a contract decision.
 * An outflow is MATCHED only when
 *   - its memo is HND1A:<attest tx>, that attest tx finalized successfully, called attest_release (payee = the worker the contract recorded)
 *     or attest_refund (payee = the hiring agent account), for THIS task, and view_task shows Released / Refunded; or
 *   - it is the worker-pre-signed refund (memo QHR2:<task id> or QHR3:<task id>) and view_task shows Refunded.
 * Anything else is FLAGGED, with the reason. Pure decision logic over injected reads (the API wires the chain).
 */
export interface OutflowFact { tx: string; from: string; to: string; amountMicro: string; memo: string | null; finalizedOk: boolean }
export interface WatchedTask { id: string; escrow: string; policyTaskId: string | null; policyInstance: string | null; agentAccount: string; workerAccount: string | null }
export interface AttestRead { ok: boolean; method: string | null; policyTaskIdParam: string | null; contract: string | null; reject: string | null }
export interface WatchReaders { readAttest(tx: string): Promise<AttestRead>; contractStatus(t: WatchedTask): Promise<{ status: string; worker: string | null } | null> }
export interface Classified { status: 'matched' | 'flagged'; reason: string; decision?: { attestTx?: string; contractStatus?: string } }

/** Known tests that are published with an explanation (they are flagged all the same). */
export const KNOWN_FLAGS: Record<string, string> = {
  '7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401': 'E4b, disclosed. A test on 3 Dec 2026: the hirer agent key, a worker key and ONE verifier key moved 0.01 EUDemo out of an escrow to the agent. The chain accepts that signer set (that is the weakness E4b names); no contract decision backs it and its memo carries no attest tx. Custody v3 removes the hirer key from new escrows. docs/E4b.md.',
  '14ba08e9e247be34b4a117d77e2aee0c0a4ed165b0099a76c924bc9b1d2e1808': 'Custody v3 probe on 6 Dec 2026 (no-hirer-key escrow; pre-signed refund / 4-key release). This is the pre-signed refund to the hirer from the probe escrow; the probe escrow is not a task-book task.',
  'ab7431b80b42010a2e1abc0ab7b44a8eedcee6f222fb2b183e6ddeb75da2f62b': 'Custody v3 probe on 6 Dec 2026 (no-hirer-key escrow; pre-signed refund / 4-key release). This is the 4-key release (keys 0, 1, 2, 3) from the probe escrow; the probe escrow is not a task-book task.',
};

export async function classifyOutflow(o: OutflowFact, task: WatchedTask | undefined, r: WatchReaders): Promise<Classified> {
  const known = KNOWN_FLAGS[o.tx];
  const flag = (reason: string): Classified => ({ status: 'flagged', reason: known ? `${reason} ${known}` : reason });
  if (!o.finalizedOk) return flag('The transfer did not finalize successfully, so it is not counted as an outflow.');
  if (!task) return flag('This escrow account is not bound to any task in the task book, so no contract decision can back the outflow.');
  const memo = o.memo ?? '';
  const pre = /^QHR[23]:(.+)$/.exec(memo);
  if (pre) {
    if (pre[1] !== task.id) return flag(`The refund memo names task ${pre[1]}, this escrow belongs to ${task.id}.`);
    if (o.to !== task.agentAccount) return flag('A pre-signed refund must go to the hiring agent account; this one went elsewhere.');
    const st = await r.contractStatus(task);
    if (!st) return flag('The policy contract could not be read, so the refund is not confirmed.');
    return st.status === 'Refunded' ? { status: 'matched', reason: 'Worker-pre-signed refund to the hiring agent; view_task shows Refunded.', decision: { contractStatus: st.status } } : flag(`view_task shows ${st.status}, not Refunded.`);
  }
  const m = /^HND1A:([0-9a-f]{64})$/.exec(memo);
  if (!m) return flag('The transfer carries no HND1A:<attest tx> memo (and is not a pre-signed refund), so no contract decision is named.');
  if (!task.policyTaskId) return flag('The task has no policy task id.');
  const a = await r.readAttest(m[1]);
  if (!a.ok) return flag('The attest tx named in the memo did not succeed on chain' + (a.reject ? ` (${a.reject})` : '') + '.');
  if (a.policyTaskIdParam !== String(task.policyTaskId)) return flag('The attest tx named in the memo is for another policy task.');
  if (task.policyInstance && a.contract && a.contract !== task.policyInstance) return flag('The attest tx was sent to another policy contract than the task\'s.');
  const st = await r.contractStatus(task);
  if (!st) return flag('The policy contract could not be read, so the decision is not confirmed.');
  if (a.method === 'attest_release') {
    if (st.status !== 'Released') return flag(`The memo names attest_release but view_task shows ${st.status}.`);
    if (!st.worker || o.to !== st.worker) return flag('The payee is not the worker the contract recorded at accept.');
    return { status: 'matched', reason: 'attest_release finalized, view_task shows Released, payee is the recorded worker.', decision: { attestTx: m[1], contractStatus: st.status } };
  }
  if (a.method === 'attest_refund') {
    if (st.status !== 'Refunded') return flag(`The memo names attest_refund but view_task shows ${st.status}.`);
    if (o.to !== task.agentAccount) return flag('A refund must go to the hiring agent account; this one went elsewhere.');
    return { status: 'matched', reason: 'attest_refund finalized, view_task shows Refunded, payee is the hiring agent account.', decision: { attestTx: m[1], contractStatus: st.status } };
  }
  return flag(`The memo names a ${a.method ?? 'unknown'} call, not attest_release or attest_refund.`);
}

/** Every 64-hex string in the committed evidence files: candidate transaction hashes the watcher also reads, so test transfers out of escrows that are not in the task book are found. */
export function evidenceHashes(dir: string): string[] {
  const out = new Set<string>();
  try { for (const f of readdirSync(dir)) if (f.endsWith('.json')) for (const m of readFileSync(resolve(dir, f), 'utf8').matchAll(/\b[0-9a-f]{64}\b/g)) out.add(m[0]); } catch { /* no evidence directory */ }
  return [...out];
}

export const reportHash = (report: unknown): string => createHash('sha256').update(JSON.stringify(report)).digest('hex');

/**
 * Silence watcher (read-only). A task whose proof was submitted and that has no decision after its deadline + 24 h is "decision overdue":
 * the contract offers the worker no on-chain exit from ProofSubmitted, so the silence is made public with the account responsible for
 * the next attest (the policy verifier account) and how long it has lasted.
 */
export interface OverdueCandidate { id: string; status: string; deadline: string; proofSubmittedAt: string | null; policyTaskId: string | null; verdict?: string | null }
export interface OverdueRow {
  kind: 'decision overdue'; taskId: string; policyTaskId: string | null; status: string;
  /** the account that sends attest_release / attest_refund on qhands_policy */
  responsibleVerifier: string;
  proofSubmittedAt: string; overdueSince: string;
  /** time since the proof was submitted with no decision */
  silence: { ms: number; hours: number; minutes: number; text: string };
  /** time past deadline + grace */
  overdueBy: { ms: number; hours: number; minutes: number; text: string };
}
/** Statuses in which a proof was submitted and nobody decided yet (a rejection opens a dispute that still waits for a decision). */
export const UNDECIDED_AFTER_PROOF = ['proof_submitted', 'disputed'] as const;
const span = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60_000)); const hours = Math.floor(m / 60), minutes = m % 60; return { ms: Math.max(0, ms), hours, minutes, text: `${hours} h ${minutes} min` }; };

export function decisionOverdue(tasks: OverdueCandidate[], o: { nowMs: number; verifierAccount: string; graceHours?: number }): OverdueRow[] {
  const grace = (o.graceHours ?? 24) * 3600_000;
  const rows: OverdueRow[] = [];
  for (const t of tasks) {
    if (!(UNDECIDED_AFTER_PROOF as readonly string[]).includes(t.status) || !t.proofSubmittedAt) continue;
    const due = Date.parse(t.deadline) + grace, sub = Date.parse(t.proofSubmittedAt);
    if (!Number.isFinite(due) || !Number.isFinite(sub) || !(o.nowMs > due)) continue;
    rows.push({ kind: 'decision overdue', taskId: t.id, policyTaskId: t.policyTaskId, status: t.status, responsibleVerifier: o.verifierAccount, proofSubmittedAt: new Date(sub).toISOString(), overdueSince: new Date(due).toISOString(), silence: span(o.nowMs - sub), overdueBy: span(o.nowMs - due) });
  }
  return rows.sort((a, b) => b.silence.ms - a.silence.ms);
}
