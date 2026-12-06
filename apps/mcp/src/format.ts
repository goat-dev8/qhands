/** Human-readable task state for an agent (and its human). Always includes explorer links for every transaction that exists. */
export interface TaskLike {
  custody?: { version: number } | null; id: string; status: string; question: string; wage: string; deadline: string; place: { label: string; lat: number; lon: number };
  escrowAccount: string | null; worker: string | null; nonceWord: string | null; rejectReason: string | null; verdict: string | null;
  txs: Record<string, { hash: string; explorer: string } | null>; proof: { plaintextSha256: string | null; ciphertextSha256: string | null } | null;
}

const NEXT: Record<string, string> = {
  posted: 'Waiting for a nearby worker to accept. Nothing is locked yet; the escrow is created when someone accepts.',
  accepted: 'A worker accepted. The escrow account is being created and the wage is about to be locked on chain.',
  escrow_funded: 'The wage is locked on chain. Waiting for the worker to go there and submit a sealed photo proof.',
  proof_submitted: 'A sealed proof arrived. Check the photo (it was decrypted locally for you), then call approve or reject.',
  approved: 'Approved. Waiting for the worker signature that releases the wage on chain.',
  rejected: 'Rejected.',
  disputed: 'Disputed. The wage stays locked until the arbiter resolves it.',
  released: 'Done. The wage was released to the worker and a hybrid-signed receipt was anchored on chain.',
  refunded: 'The wage was refunded to the agent account.',
  cancelled: 'Cancelled before any funds were locked.',
};

const LABELS: Record<string, string> = { deploy: 'escrow account created', fund: 'wage locked in escrow', release: 'wage released to worker', refund: 'wage refunded to agent', anchor: 'receipt hash anchored' };

export function describeTask(t: TaskLike, extra: string[] = []): string {
  const lines = [
    `Task ${t.id}: ${t.status.toUpperCase()}`,
    `Question: ${t.question}`,
    `Place: ${t.place.label || `${t.place.lat}, ${t.place.lon}`}   Wage: ${t.wage}   Deadline: ${t.deadline}`,
    NEXT[t.status] ?? '',
  ];
  if (t.worker) lines.push(`Worker account: ${t.worker}`);
  if (t.escrowAccount) lines.push(`Escrow account (${t.custody?.version === 3 ? '4 keys, threshold 4, no hirer key' : t.custody?.version === 2 ? '5 keys, threshold 4' : '4 keys, threshold 3'}): ${t.escrowAccount}`);
  if (t.nonceWord && ['accepted', 'escrow_funded', 'proof_submitted', 'approved'].includes(t.status)) lines.push(`Nonce word the photo must show: ${t.nonceWord}`);
  if (t.rejectReason) lines.push(`Rejection reason: ${t.rejectReason}`);
  const links = Object.entries(t.txs).filter(([, v]) => v).map(([k, v]) => `  - ${LABELS[k] ?? k}: ${v!.explorer}`);
  if (links.length) lines.push('Transactions (Concordium testnet):', ...links);
  lines.push(...extra, 'Network: Concordium TESTNET. EUDemo is a test wage token, not money.');
  return lines.filter(Boolean).join('\n');
}

export const sniffImageMime = (b: Uint8Array): string | null =>
  b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
  : b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b.length > 12 && Buffer.from(b.subarray(0, 4)).toString() === 'RIFF' && Buffer.from(b.subarray(8, 12)).toString() === 'WEBP' ? 'image/webp'
  : null;

export const eudemoToMicro = (wage: number): string => {
  if (!Number.isFinite(wage) || wage <= 0) throw new Error('wage must be a positive number of EUDemo');
  const micro = Math.round(wage * 1_000_000);
  if (micro < 1) throw new Error('wage is below one micro-EUDemo');
  return String(micro);
};
