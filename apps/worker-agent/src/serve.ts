import { serve } from '@hono/node-server';
import type { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import type { HybridKeys } from '@qhands/receipt';

export async function listen(app: Hono, port = 0): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' });
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const p = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${p}`, port: p, close: () => new Promise<void>(r => { server.close(() => r()); (server as any).closeAllConnections?.(); }) };
}

/** Loads a keys file written by scripts/register-*agent.ts ({ ed:{sk,pk}, pq:{sk,pk} }). Private: never printed. */
export function loadHybridKeys(file: string): HybridKeys {
  const k = JSON.parse(readFileSync(file, 'utf8'));
  const b = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
  return { ed25519: { secretKey: b(k.ed.sk), publicKey: b(k.ed.pk) }, mldsa65: { secretKey: b(k.pq.sk), publicKey: b(k.pq.pk) } };
}
