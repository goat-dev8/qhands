import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

/** HMAC request signing between the API and the verifier. Secret comes from env, never logged. */
export const HMAC_HEADERS = { ts: 'x-hands-ts', sig: 'x-hands-sig' } as const;
export const HMAC_MAX_SKEW_MS = 60_000;

const bodyHash = (body: string) => createHash('sha256').update(body).digest('hex');
const mac = (secret: string, ts: string, method: string, path: string, body: string) =>
  createHmac('sha256', secret).update(`${ts}.${method.toUpperCase()}.${path}.${bodyHash(body)}`).digest('hex');

export function signRequest(secret: string, method: string, path: string, body: string, now = Date.now()): Record<string, string> {
  const ts = String(now);
  return { [HMAC_HEADERS.ts]: ts, [HMAC_HEADERS.sig]: mac(secret, ts, method, path, body) };
}

export function verifyRequest(secret: string, method: string, path: string, body: string, headers: { ts?: string | null; sig?: string | null }, now = Date.now()): { ok: true } | { ok: false; reason: string } {
  if (!headers.ts || !headers.sig) return { ok: false, reason: 'missing signature headers' };
  const t = Number(headers.ts);
  if (!Number.isFinite(t) || Math.abs(now - t) > HMAC_MAX_SKEW_MS) return { ok: false, reason: 'timestamp outside the allowed window' };
  const want = Buffer.from(mac(secret, headers.ts, method, path, body)), got = Buffer.from(headers.sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: 'bad signature' };
  return { ok: true };
}
