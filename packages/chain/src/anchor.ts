import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { getClient, withRetry } from './client.js';
import { ChainError } from './redact.js';
import { EXPLORER_TX, defaultConfig } from './config.js';
import { KeySigner, accountSignerFrom } from './keys.js';
import { SubmitCtx, summarizeTx, TxResult } from './tx.js';
import { sponsorAccount, sponsorSigner } from './sponsor.js';

export const ANCHOR_PREFIX = 'HND1';

/** "HND1" + sha256(canonical bytes) = 36 bytes. */
export function anchorBytes(canonicalBytes: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from(ANCHOR_PREFIX), createHash('sha256').update(canonicalBytes).digest()]);
}
export const anchorFromHash = (sha256hex: string): Buffer => Buffer.concat([Buffer.from(ANCHOR_PREFIX), Buffer.from(sha256hex, 'hex')]);

export interface AnchorResult { tx: TxResult; dataHex: string; sha256: string }

/** Sponsored RegisterData. The sender needs 0 CCD. */
export async function anchorData(o: { sender: string; signers: KeySigner[]; sha256hex?: string; canonicalBytes?: Uint8Array; rawDataHex?: string }, ctx: SubmitCtx = {}): Promise<AnchorResult> {
  const data = o.rawDataHex ? Buffer.from(o.rawDataHex, 'hex') : o.sha256hex ? anchorFromHash(o.sha256hex) : anchorBytes(o.canonicalBytes!);
  if (data.length > 256) throw new Error('RegisterData payload is limited to 256 bytes');
  ctx.budget?.assertAllowed({ agent: ctx.agentId, worker: ctx.workerId });
  const S = sdk.AccountAddress.fromBase58(o.sender);
  const sp = await sponsorAccount(ctx.cfg);
  const n = await withRetry(() => getClient().getNextAccountNonce(S), { label: 'nonce' });
  const tx = sdk.Transaction.registerData({ data: new sdk.DataBlob(data as any) })
    .addMetadata({ sender: S, nonce: n.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) })
    .addMultiSig(BigInt(o.signers.length))
    .addSponsor(sp.accountAddress)
    .build();
  const signed = await sdk.Transaction.sponsor(await sdk.Transaction.sign(tx, accountSignerFrom(o.signers)) as any, sponsorSigner(ctx.cfg ?? defaultConfig()));
  const t0 = Date.now();
  try {
    const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
    await getClient().waitForTransactionFinalization(h, 180_000);
    const r = await summarizeTx(h.toString(), Date.now() - t0);
    ctx.budget?.record({ agent: ctx.agentId, worker: ctx.workerId }, BigInt(r.sponsorCostMicro));
    return { tx: r, dataHex: data.toString('hex'), sha256: data.subarray(4).toString('hex') };
  } catch (e) { throw e instanceof ChainError ? e : new ChainError(e); }
}

export interface AnchorReadback { found: boolean; dataHex?: string; matches: boolean; sender?: string; blockHash?: string }

/** Pure part of readAnchor, unit tested against a recorded getBlockItemStatus of a sponsored tx. */
export function anchorFromBlockItem(item: any, expectedDataHex?: string): AnchorReadback {
  const s = item?.outcome?.summary;
  // Sponsored (v1) transactions summarise as { dataRegistered: { data } }; older shapes use events[]. Accept both.
  const ev = s?.dataRegistered ?? (s?.events ?? []).find((e: any) => e.tag === 'DataRegistered');
  if (!ev) return { found: false, matches: false };
  const raw = ev.data;
  const hex = String(typeof raw === 'string' ? raw : raw?.hex ?? '').toLowerCase();
  return { found: true, dataHex: hex, matches: expectedDataHex ? hex === expectedDataHex.toLowerCase() : true, sender: String(s.sender?.address ?? s.sender ?? ''), blockHash: String(item.outcome.blockHash) };
}

/** Reads the registered data back from the chain and compares it with what we expect. */
export async function readAnchor(txHash: string, expectedDataHex?: string): Promise<AnchorReadback> {
  const item: any = await withRetry(() => getClient().getBlockItemStatus(sdk.TransactionHash.fromHexString(txHash)), { label: 'blockItemStatus' });
  return anchorFromBlockItem(item, expectedDataHex);
}
export const anchorExplorer = EXPLORER_TX;
