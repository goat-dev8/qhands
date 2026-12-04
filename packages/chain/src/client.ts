import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { credentials } from '@grpc/grpc-js';
import { ChainError, safeErr } from './redact.js';
import { TESTNET } from './config.js';

export type NodeClient = ConcordiumGRPCNodeClient;

let shared: NodeClient | undefined;
/** Testnet only, TLS. */
export function getClient(): NodeClient {
  return (shared ??= new ConcordiumGRPCNodeClient(TESTNET.host, TESTNET.port, credentials.createSsl(), { timeout: 20_000 }));
}

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(`${label} timed out after ${ms} ms`), { code: 'TIMEOUT' })), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t)) as Promise<T>;
}

export interface RetryOpts { tries?: number; baseMs?: number; timeoutMs?: number; label?: string; retryOn?: (e: ChainError) => boolean }

/**
 * Retry with exponential backoff and a per-attempt timeout. Errors are redacted ChainErrors.
 * node_rejected errors are NOT retried (a node rejection is an answer, not a glitch).
 */
export async function withRetry<T>(fn: () => Promise<T>, o: RetryOpts = {}): Promise<T> {
  const { tries = 5, baseMs = 1000, timeoutMs = 30_000, label = 'call' } = o;
  let last: ChainError | undefined;
  for (let i = 0; i < tries; i++) {
    try { return await withTimeout(fn(), timeoutMs, label); }
    catch (e) {
      last = e instanceof ChainError ? e : new ChainError(e);
      const retry = o.retryOn ? o.retryOn(last) : last.kind === 'transient' || last.kind === 'timeout';
      if (!retry || i === tries - 1) break;
      await sleep(baseMs * 2 ** i);
    }
  }
  throw last!;
}

/** Run something and convert any throw into a redacted ChainError. */
export async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { throw e instanceof ChainError ? e : new ChainError(e); }
}
export { safeErr };
