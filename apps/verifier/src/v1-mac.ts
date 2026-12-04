import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Stable JSON: object keys sorted at every level, so a request that round-trips through a browser keeps the same bytes. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(o[k])).join(',') + '}';
}

/** How long an issued V1 request may be presented (the worker approves it in the wallet within this window). */
export const V1_REQUEST_TTL_MS = 30 * 60_000;

const material = (account: string, issuedMs: number, requestJson: unknown) => `qhands-v1-request|${account}|${issuedMs}|${canonicalJson(requestJson)}`;

/** `v1.<issuedMs>.<hex HMAC-SHA256(key, account | issuedMs | canonical request)>`. */
export function issueRequestMac(key: Buffer, account: string, issuedMs: number, requestJson: unknown): string {
  return `v1.${issuedMs}.${createHmac('sha256', key).update(material(account, issuedMs, requestJson)).digest('hex')}`;
}

/** A replay key for one issued request: the hash of the MAC (never the MAC itself). */
export const requestId = (mac: string) => createHash('sha256').update(mac).digest('hex').slice(0, 32);

export type MacCheck = { ok: true; issuedMs: number; id: string } | { ok: false; code: 'request_not_issued' | 'request_expired'; reason: string };

/** Checks that this verifier issued exactly this request JSON for exactly this account, and that it is still inside its window. */
export function checkRequestMac(key: Buffer, account: string, requestJson: unknown, mac: unknown, nowMs: number, ttlMs = V1_REQUEST_TTL_MS): MacCheck {
  const m = typeof mac === 'string' ? /^v1\.(\d{13})\.([0-9a-f]{64})$/.exec(mac) : null;
  if (!m) return { ok: false, code: 'request_not_issued', reason: 'The request carries no valid requestMac from this verifier.' };
  const issuedMs = Number(m[1]);
  const want = Buffer.from(issueRequestMac(key, account, issuedMs, requestJson).split('.')[2], 'hex');
  const got = Buffer.from(m[2], 'hex');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, code: 'request_not_issued', reason: 'This request was not issued by this verifier for this account (MAC mismatch: changed request, other account or forged).' };
  if (issuedMs > nowMs + 60_000) return { ok: false, code: 'request_not_issued', reason: 'The request is dated in the future.' };
  if (nowMs - issuedMs > ttlMs) return { ok: false, code: 'request_expired', reason: `The request expired (valid ${Math.round(ttlMs / 60_000)} minutes). Ask for a new one.` };
  return { ok: true, issuedMs, id: requestId(mac as string) };
}
