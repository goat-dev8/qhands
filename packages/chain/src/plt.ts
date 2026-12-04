import * as sdk from '@concordium/web-sdk';
import { getClient, withRetry, sleep } from './client.js';
import { ChainError } from './redact.js';
import { EUDEMO, EUDEMO_DECIMALS, TransferParams, SubmitCtx, TxResult, prepareTransfer, submitTransfer } from './tx.js';
import type { KeySigner } from './keys.js';

export const ALLOWLIST_BACKEND = 'https://allowlistapi.testnet.concordium.com';

export class RecipientNotAllowListed extends Error {
  constructor(public recipient: string) {
    super(`Recipient ${recipient} is not on the EUDemo allow-list. Paying it would fail on chain and still burn the sponsor fee, so nothing was sent.`);
    this.name = 'RecipientNotAllowListed';
  }
}
export class InsufficientTokenBalance extends Error {
  constructor(public sender: string, public have: bigint, public need: bigint) {
    super(`Sender ${sender} holds ${have} micro-EUDemo, needs ${need}.`);
    this.name = 'InsufficientTokenBalance';
  }
}

export interface AccountState { exists: boolean; ccdMicro: bigint; eudemoMicro: bigint; allowListed: boolean }

export async function getAccountState(address: string): Promise<AccountState> {
  try {
    const ai = await withRetry(() => getClient().getAccountInfo(sdk.AccountAddress.fromBase58(address)), { label: 'accountInfo' });
    const t: any = ai.accountTokens?.find((x: any) => String(x.id) === EUDEMO);
    let allowListed = false;
    if (t?.state?.moduleState) { try { allowListed = (sdk.Cbor.decode(t.state.moduleState, 'TokenModuleAccountState') as any)?.allowList === true; } catch { allowListed = false; } }
    return { exists: true, ccdMicro: BigInt(ai.accountAmount.microCcdAmount), eudemoMicro: t ? BigInt(t.state.balance.value) : 0n, allowListed };
  } catch (e) {
    const err = e instanceof ChainError ? e : new ChainError(e);
    if (/NOT_FOUND|not found/i.test(err.message) || err.code === 'NOT_FOUND') return { exists: false, ccdMicro: 0n, eudemoMicro: 0n, allowListed: false };
    throw err;
  }
}

/** Reads the allow-list flag from the account's token module state on chain. */
export async function isAllowListed(address: string): Promise<boolean> { return (await getAccountState(address)).allowListed; }

/** One faucet distribution: allow-lists the account and credits 100 EUDemo. The hosted backend can drop the first call (ECONNRESET). */
export async function faucetOnce(address: string): Promise<{ tx?: string; ms: number }> {
  const t0 = Date.now();
  const r = await fetch(ALLOWLIST_BACKEND + '/token-distribution/distribute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userAccount: address, tokenId: EUDEMO }) });
  const body = await r.text();
  if (!r.ok) throw Object.assign(new Error('faucet distribute ' + r.status + ' ' + body.slice(0, 120)), { code: r.status >= 500 ? 'UNAVAILABLE' : 'FAUCET_' + r.status });
  const { processId } = JSON.parse(body);
  for (let i = 0; i < 45; i++) {
    const st: any = await (await fetch(ALLOWLIST_BACKEND + '/token-distribution/status/' + processId)).json();
    if (st.status === 'completed') return { tx: st.result?.transactionHash, ms: Date.now() - t0 };
    if (st.status === 'failed') throw new Error('faucet distribution failed ' + String(st.error).slice(0, 100));
    await sleep(2000);
  }
  throw Object.assign(new Error('faucet status timeout'), { code: 'TIMEOUT' });
}

export interface EnsureResult { alreadyListed: boolean; attempts: number; faucetTx?: string; ms: number }

/** Idempotent: returns at once if the account is already listed. Otherwise calls the faucet with exponential backoff, up to 5 tries. */
export async function ensureAllowListed(address: string, o: { tries?: number; baseMs?: number } = {}): Promise<EnsureResult> {
  const t0 = Date.now();
  if (await isAllowListed(address)) return { alreadyListed: true, attempts: 0, ms: 0 };
  const tries = o.tries ?? 5, baseMs = o.baseMs ?? 2000;
  let last: unknown;
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await faucetOnce(address);
      // The faucet tx is finalized when its status says completed; confirm on chain.
      for (let k = 0; k < 10; k++) { if (await isAllowListed(address)) return { alreadyListed: false, attempts: i, faucetTx: r.tx, ms: Date.now() - t0 }; await sleep(1500); }
      last = new Error('faucet completed but account is not listed on chain yet');
    } catch (e) { last = e; }
    if (i < tries) await sleep(baseMs * 2 ** (i - 1));
  }
  throw new ChainError(last);
}

export interface PayOpts extends SubmitCtx { skipBalanceCheck?: boolean }

/**
 * Sponsored EUDemo transfer. The sender may hold 0 CCD.
 * Pre-checks the recipient allow-list (a non-listed recipient makes the tx fail on chain and still costs the sponsor) and the sender token balance.
 */
export async function payEUDemo(o: { sender: string; recipient: string; micro: bigint; signers: KeySigner[] }, ctx: PayOpts = {}): Promise<{ result: TxResult; params: TransferParams }> {
  const rcpt = await getAccountState(o.recipient);
  if (!rcpt.allowListed) throw new RecipientNotAllowListed(o.recipient);
  if (!ctx.skipBalanceCheck) {
    const s = await getAccountState(o.sender);
    if (s.eudemoMicro < o.micro) throw new InsufficientTokenBalance(o.sender, s.eudemoMicro, o.micro);
  }
  const params = await prepareTransfer({ sender: o.sender, recipient: o.recipient, micro: o.micro, numSignatures: o.signers.length, cfg: ctx.cfg });
  return { result: await submitTransfer(params, o.signers, ctx), params };
}

export const formatEUDemo = (micro: bigint): string => `${micro / 10n ** BigInt(EUDEMO_DECIMALS)}.${(micro % 10n ** BigInt(EUDEMO_DECIMALS)).toString().padStart(EUDEMO_DECIMALS, '0')}`;
