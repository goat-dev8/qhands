import { z } from 'zod';

const link = z.object({ hash: z.string(), explorer: z.string() }).nullable();
export const TaskSchema = z.object({
  id: z.string(), status: z.string(), displayStatus: z.string().optional(), agentToken: z.string(), agentAccount: z.string(), ownerAccount: z.string(), question: z.string(),
  place: z.object({ lat: z.number(), lon: z.number(), label: z.string() }), radiusM: z.number(), wageMicro: z.string(), wage: z.string(), deadline: z.string(),
  worker: z.string().nullable(), nonceWord: z.string().nullable(), escrowAccount: z.string().nullable(),
  txs: z.object({ deploy: link, fund: link, release: link, refund: link, anchor: link }),
  proof: z.object({ plaintextSha256: z.string().nullable(), ciphertextSha256: z.string(), submittedAt: z.string().nullable() }).nullable(),
  rejectReason: z.string().nullable(), verdict: z.string().nullable(), receiptHash: z.string().nullable(), anchorError: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(),
  distanceM: z.number().optional(),
  policy: z.object({ contract: z.string().nullable().optional(), taskId: z.union([z.string(), z.number()]).nullable().optional() }).passthrough().nullable().optional(),
  custody: z.object({ version: z.number(), keys: z.array(z.string()), credentialThreshold: z.number(), teamKeys: z.number(), release: z.string(), refund: z.string(), limit: z.string() }).optional(),
});
export type Task = z.infer<typeof TaskSchema>;

export const WhoSchema = z.object({
  taskId: z.string(), agentToken: z.string(), ownerAccount: z.string(),
  badge: z.object({ state: z.enum(['valid', 'invalid', 'unknown']), reason: z.string(), checks: z.record(z.boolean().nullable()).optional() }),
  cardHashMatch: z.boolean().nullable(), cardSha256: z.string().nullable().optional(), registeredAt: z.string().nullable(), registryAgeDays: z.number().nullable(),
  pqKeyHash: z.string().nullable().optional(), pq_signed: z.boolean().nullable().optional(), ml_dsa_key_hash: z.string().nullable().optional(),
  controls: z.object({
    identityOwner: z.object({ account: z.string(), what: z.string().optional() }),
    signer: z.object({ account: z.string(), pqKeyHash: z.string().nullable().optional(), what: z.string().optional() }),
    paymentWallet: z.object({ account: z.string().nullable(), separateFromOwner: z.boolean(), what: z.string().optional() }),
  }).optional(),
  convenience: z.object({ source: z.string(), state: z.enum(['valid', 'invalid', 'unavailable']), ownerAccount: z.string().nullable(), detail: z.string() }).nullable().optional(),
  authority: z.object({ source: z.string(), state: z.string(), reason: z.string(), ownerAccount: z.string().nullable(), status: z.string().nullable(), paymentWallet: z.string().nullable() }).passthrough().nullable().optional(),
  ownerAgrees: z.boolean().nullable().optional(),
  note: z.string().optional(),
});
export type Who = z.infer<typeof WhoSchema>;

export const StepSchema = z.object({
  key: z.string(), label: z.string(), status: z.enum(['pending', 'running', 'done', 'failed']), startedAt: z.string().optional(), elapsedMs: z.number().optional(),
  tx: z.object({ hash: z.string(), explorer: z.string() }).optional(), detail: z.string().optional(),
});
export const JobSchema = z.object({
  id: z.string(), label: z.string(), state: z.enum(['running', 'done', 'failed']), startedAt: z.string(), finishedAt: z.string().optional(), elapsedMs: z.number().optional(), taskId: z.string().optional(), error: z.string().optional(),
  steps: z.array(StepSchema), team: z.object({ label: z.string(), agentToken: z.string(), agentAccount: z.string(), workerAccount: z.string() }),
  ownerKit: z.object({ kind: z.literal('hands-owner-key'), label: z.string(), agentToken: z.string(), tasks: z.record(z.string()), kemSecretKey: z.string() }).optional(),
});
export type Job = z.infer<typeof JobSchema>;
export type Step = z.infer<typeof StepSchema>;

export const DemoStatusSchema = z.object({
  network: z.string(), label: z.string(), team: z.object({ agentToken: z.string(), agentAccount: z.string(), workerAccount: z.string(), note: z.string() }),
  limit: z.object({ perDay: z.number(), usedToday: z.number(), leftToday: z.number(), resetsAt: z.string() }), activeJobId: z.string().nullable(),
  recent: z.array(z.object({ jobId: z.string(), state: z.string(), startedAt: z.string(), elapsedMs: z.number().optional(), taskId: z.string().optional(), steps: z.array(z.object({ key: z.string(), status: z.string(), tx: z.object({ hash: z.string(), explorer: z.string() }).optional() })) })),
});
export type DemoStatus = z.infer<typeof DemoStatusSchema>;

/** network: a signed transaction offered to the Concordium node (refused before broadcast); local: API code or a registry read, no transaction; recorded: an earlier real transaction, linked */
export const MechanismSchema = z.enum(['network', 'local', 'recorded']);
export type Mechanism = z.infer<typeof MechanismSchema>;
export const AttackCaseSchema = z.object({ id: z.string(), group: z.string(), title: z.string(), expect: z.string(), kind: z.enum(['live check', 'recorded tx']), mechanism: MechanismSchema, note: z.string().optional(), evidenceProbe: z.string().optional() });
export type AttackCase = z.infer<typeof AttackCaseSchema>;
export const AttackResultSchema = z.object({
  case: z.string(), title: z.string(), kind: z.enum(['live check', 'recorded tx']), mechanism: MechanismSchema, pass: z.boolean(), verdict: z.string(), verdictText: z.string(),
  /** true for live checks: a dry run, no funds can move */ dryRun: z.boolean(), movedFunds: z.boolean(), at: z.string(),
  checks: z.array(z.object({ label: z.string(), verdictText: z.string(), pass: z.boolean() })).optional(), ms: z.number(), source: z.string(),
  evidence: z.object({ file: z.string().nullable(), probe: z.string().optional(), status: z.string().optional(), checks: z.string().optional(), txs: z.array(z.object({ label: z.string(), hash: z.string(), explorer: z.string() })) }),
});
export type AttackResult = z.infer<typeof AttackResultSchema>;

export const EvidenceSchema = z.object({
  file: z.string().nullable(), startedAt: z.string().optional(), network: z.string().optional(), sponsorCcdSpent: z.string().optional(),
  probes: z.array(z.object({ id: z.string(), title: z.string(), claim: z.string(), status: z.string(), checks: z.object({ pass: z.number(), total: z.number() }), txs: z.array(z.object({ label: z.string(), hash: z.string(), explorer: z.string() })) })),
  txCount: z.number(), aborted: z.array(z.string()), others: z.array(z.string()), readmeProven: z.string().nullable().optional(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;
