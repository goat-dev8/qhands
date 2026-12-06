import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from './api';

export * from './facts';

const CheckSchema = z.object({ id: z.string(), title: z.string(), status: z.enum(['pass', 'warn', 'fail', 'not_checked', 'not_applicable']), detail: z.string(), source: z.string(), link: z.object({ label: z.string(), url: z.string() }).optional() });
export const VerdictSchema = z.object({
  verdict: z.enum(['PAY', 'HOLD', 'BLOCK']), subject: z.object({ kind: z.string(), agentToken: z.string(), badgeAddress: z.string(), taskId: z.string().optional(), policyTaskId: z.string().nullable().optional(), worker: z.string().nullable().optional() }),
  checks: z.array(CheckSchema), coverage: z.object({ checked: z.array(z.string()), not_checked: z.array(z.object({ id: z.string(), reason: z.string() })), not_applicable: z.array(z.object({ id: z.string(), reason: z.string() })), outOfScope: z.array(z.string()) }),
  reasons: z.array(z.string()), labels: z.array(z.string()), at: z.string(),
});
export type VerdictT = z.infer<typeof VerdictSchema>;
export const useVerdict = (q: { agent?: string; task?: string } | null) => useQuery({
  queryKey: ['verdict', q], enabled: !!q, retry: 0, staleTime: 30_000,
  queryFn: () => api(`/verdict?${q!.task ? 'task=' + encodeURIComponent(q!.task) : 'agent=' + encodeURIComponent(q!.agent ?? '')}`, VerdictSchema),
});

const Tx = z.object({ label: z.string(), hash: z.string(), explorer: z.string(), ok: z.boolean(), reject: z.string().nullable().optional(), method: z.string().nullable().optional() });
export type RecordedTx = z.infer<typeof Tx>;
const Rec = z.object({ residence: z.string(), validUntil: z.string(), vaaTx: z.string(), teamDemoRecord: z.boolean() }).nullable();
export const ImpostorLiveSchema = z.object({
  taskId: z.string(), country: z.string(), contract: z.string(), displayName: z.string(), readAt: z.string(), source: z.string(),
  lookAlike: z.object({ account: z.string(), contractAnswer: z.string(), refused: z.boolean(), record: Rec }),
  honest: z.object({ account: z.string(), record: Rec, recordFitsTask: z.boolean() }),
});
export const ImpostorEvidenceSchema = z.object({ file: z.string(), at: z.string(), taskId: z.string(), country: z.string(), displayNameShownToTheAgent: z.string(), label: z.string(), txs: z.array(Tx) }).passthrough();
export const RevokeEvidenceSchema = z.object({ file: z.string(), at: z.string(), taskId: z.string(), worker: z.string(), label: z.string(), controlAccepted: z.boolean(), txs: z.array(Tx), originalRecord: z.object({ expiresMs: z.number(), residence: z.string() }).passthrough(), recordAfterRestore: z.object({ expiresMs: z.number(), residence: z.string() }).passthrough().nullable() }).passthrough();
export const useImpostorLive = (enabled = true) => useQuery({ queryKey: ['impostor-live'], enabled, retry: 0, staleTime: 20_000, queryFn: () => api('/funnel/impostor/live', ImpostorLiveSchema) });
export const useImpostorEvidence = () => useQuery({ queryKey: ['impostor-ev'], retry: 0, queryFn: () => api('/funnel/impostor', ImpostorEvidenceSchema) });
export const useRevokeEvidence = () => useQuery({ queryKey: ['revoke-ev'], retry: 0, queryFn: () => api('/funnel/revoke', RevokeEvidenceSchema) });

export const LiveNumbersSchema = z.object({
  tasks: z.number(), released: z.number(), readAt: z.string(),
  newestReleased: z.object({ id: z.string(), wage: z.string(), releaseTx: z.string().nullable(), fundTx: z.string().nullable(), anchorTx: z.string().nullable() }).nullable(),
  attacks: z.object({ run: z.number(), passed: z.number(), movedFunds: z.number(), newestAt: z.string().nullable(), liveCases: z.number() }).nullable(),
});
export const useLiveNumbers = () => useQuery({ queryKey: ['funnel-live'], retry: 1, refetchInterval: 30_000, queryFn: () => api('/funnel/live', LiveNumbersSchema) });

const Row = z.object({
  task: z.string(), custodyVersion: z.number().nullable(), status: z.string(), displayStatus: z.string(), escrow: z.string().nullable(), wage: z.string(), wageMicro: z.string(),
  fundTx: z.string().nullable(), releaseTx: z.string().nullable(), refundTx: z.string().nullable(), attestTx: z.string().nullable(), fundedMicro: z.string(), outMicro: z.string(), balanceMicro: z.string().nullable(), reconciles: z.boolean().nullable(),
  receipt: z.object({ present: z.boolean(), signaturesOk: z.boolean().nullable(), anchored: z.boolean() }), watcher: z.enum(['matched', 'flagged', 'none', 'unread']), label: z.string().nullable(), agentToken: z.string(),
});
const Out = z.object({ tx: z.string(), from: z.string(), to: z.string(), amountMicro: z.string(), memo: z.string().nullable(), task: z.string().nullable(), escrow: z.string(), classification: z.enum(['matched', 'flagged']), reason: z.string(), explorer: z.string(), source: z.string() });
export const AuditSchema = z.union([
  z.object({ computing: z.literal(true), message: z.string() }),
  z.object({
    computing: z.undefined().optional(), generatedAt: z.string(), rows: z.array(Row),
    totals: z.object({ tasks: z.number(), fundedMicro: z.string(), releasedMicro: z.string(), refundedMicro: z.string(), stillInEscrowMicro: z.string(), flaggedOutMicro: z.string(), unexplainedMicro: z.string(), reconciles: z.boolean(), formula: z.string(), faucetAllowanceMicro: z.string() }),
    watcher: z.object({ scope: z.string().optional(), escrowsWatched: z.number(), outflowsRead: z.number(), matched: z.number(), flagged: z.number(), flaggedOutflows: z.array(Out), method: z.string(), limits: z.array(z.string()), reportSha256: z.string() }),
    unread: z.array(z.string()),
  }),
]);
export const useAudit = () => useQuery({ queryKey: ['audit'], retry: 0, staleTime: 60_000, refetchInterval: q => ((q.state.data as { computing?: boolean } | undefined)?.computing ? 8000 : false), queryFn: () => api('/audit', AuditSchema) });

/** custody shape from the task's own custody object (the API is the single source of truth for keys and threshold). */
export function custodyText(c: { version: number; keys: string[]; credentialThreshold: number } | null | undefined, version?: number | null): string {
  if (c) return `custody v${c.version}: ${c.keys.length} keys, threshold ${c.credentialThreshold}`;
  if (version === 2) return 'custody v2: 5 keys, threshold 4';
  if (version === 3) return 'custody v3';
  return 'custody v1: 4 keys, threshold 3';
}
