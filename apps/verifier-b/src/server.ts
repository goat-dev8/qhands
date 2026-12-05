import { serve } from '@hono/node-server';
import { type ChainView, type PolicyClient } from '@qhands/verifier';
import { buildVerifierB, buildVerifierBFromEnv } from './env.js';
import { chainProbe } from './probe.js';

/** A local or Render-style listener (the production host is Vercel, see vercel.ts; both serve the same app). */
export async function startVerifierB(o: { port?: number; rootKeyHex: string; hmacSecret: string; chain?: ChainView; policy?: PolicyClient; now?: () => Date }) {
  const { core, app } = buildVerifierB(o);
  const server = serve({ fetch: app.fetch, port: o.port ?? 0, hostname: process.env.HOST ?? '127.0.0.1' });
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as { port: number }).port;
  return { core, app, port, url: `http://127.0.0.1:${port}`, close: () => new Promise<void>(r => { server.close(() => r()); (server as any).closeAllConnections?.(); }) };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('apps/verifier-b/src/server.ts')) {
  try {
    const { app } = buildVerifierBFromEnv({ probe: chainProbe });
    const port = Number(process.env.PORT ?? process.env.VERIFIER_B_PORT ?? 8791);
    const server = serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' });
    void server; console.log('qhands verifier B listening on port ' + port + ' (escrow key B only, no database, finalized-state reads)');
  } catch (e) { console.error(String((e as Error).message)); process.exit(2); }
}
