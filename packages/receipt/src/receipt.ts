import { z } from 'zod';
import { canonicalBytes } from './canonical.js';
import { sha256hex } from './util.js';

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

/** The wage receipt. Money values are decimal strings of micro-units, never floats. */
export const ReceiptSchema = z.object({
  v: z.literal(1),
  type: z.literal('hands-receipt'),
  network: z.literal('concordium-testnet'),
  taskId: z.string().min(1),
  agentToken: z.string().min(1),
  agentAccount: z.string().min(1),
  workerAccount: z.string().min(1),
  escrowAccount: z.string().min(1),
  asset: z.literal('EUDemo'),
  amountMicro: z.string().regex(/^\d+$/),
  decimals: z.literal(6),
  nonceWord: z.string(),
  proofPlaintextSha256: hex64.nullable(),
  proofCiphertextSha256: hex64.nullable(),
  fundTx: hex64,
  releaseTx: hex64,
  /** key indexes that signed the release (escrow credential key indexes) */
  releaseKeyIndexes: z.array(z.number().int().min(0).max(3)).min(3),
  verdict: z.enum(['approved', 'auto_released', 'arbiter_released']),
  decidedAt: z.string(),
  /** sha256 of the ML-DSA-65 public key the service signs receipts with, so it can be pinned and put in registry metadata */
  signerPqKeyHash: hex64,
  /**
   * Optional: the owner consent this hire was approved with (QHC1 RegisterData anchor tx and the sha256 of the exact question).
   * Inside the hashed and signed part. Receipts issued without it keep exactly their old bytes and hash.
   */
  consent: z.object({ tx: hex64, questionHash: hex64 }).strict().optional(),
});
export type Receipt = z.infer<typeof ReceiptSchema>;

export const receiptBytes = (r: Receipt): Uint8Array => canonicalBytes(ReceiptSchema.parse(r));
export const receiptSha256 = (r: Receipt): string => sha256hex(receiptBytes(r));
