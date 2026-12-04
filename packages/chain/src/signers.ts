import * as sdk from '@concordium/web-sdk';
import { getClient, withRetry } from './client.js';

export interface SignerSet { blockHash: string; senderKeyIndexes: number[]; sponsorKeyIndexes: number[] }

/**
 * Reads, from the chain itself, which credential key indexes signed a transaction (sender side and sponsor side).
 * Uses the node's GetBlockItems stream for the block that finalized the transaction.
 * Returns null if the transaction is not found in that block (for example credential deployments).
 */
export async function readSignerSet(txHash: string): Promise<SignerSet | null> {
  const c: any = getClient();
  const item: any = await withRetry(() => c.getBlockItemStatus(sdk.TransactionHash.fromHexString(txHash)), { label: 'blockItemStatus' });
  const blockHash = item.outcome?.blockHash ? String(item.outcome.blockHash) : '';
  if (!blockHash) return null;
  const call = c.client.getBlockItems({ blockHashInput: { oneofKind: 'given', given: { value: Buffer.from(blockHash, 'hex') } } });
  for await (const bi of call.responses) {
    if (Buffer.from(bi.hash?.value ?? []).toString('hex') !== txHash.toLowerCase()) continue;
    const at: any = bi.blockItem?.accountTransactionV1 ?? bi.blockItem?.accountTransaction;
    if (!at) return null;
    const keys = (m: any): number[] => Object.values(m?.signatures ?? {}).flatMap((cred: any) => Object.keys(cred.signatures ?? {}).map(Number)).sort((a, b) => a - b);
    const sender = at.signatures?.senderSignatures ?? (at.signature ? at.signature : undefined);
    return { blockHash, senderKeyIndexes: keys(sender), sponsorKeyIndexes: keys(at.signatures?.sponsorSignatures) };
  }
  return null;
}
