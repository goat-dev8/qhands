import { createHash } from 'node:crypto';
import { serve } from '@hono/node-server';
import { roleSigningKeyHex, registerSecret, isHosted } from '@qhands/chain';
import { KeyStore, VerifierCore, deriveTaskKey, createRealChainView, type ChainView, type PolicyClient } from '@qhands/verifier';
import { createVerifierBApp } from './app.js';
import { createFinalizedPolicyClient } from './policy-final.js';

/**
 * Verifier B. It derives its per-task escrow key from ONE root key (credential 9 of the team identity, QHANDS_CRED_KEY_9 on the host) and
 * keeps nothing on disk and no database: the key of a task is re-derived on demand and the escrow on chain must hold exactly that key at index 3.
 * "Never both directions" is enforced by the contract itself (a task is Released or Refunded, never both), which B reads before signing.
 */
export async function startVerifierB(o: { port?: number; rootKeyHex: string; hmacSecret: string; chain?: ChainView; policy?: PolicyClient; now?: () => Date }) {
  const kek = createHash('sha256').update('qhands-verifier-b-kek|' + o.rootKeyHex).digest();
  const store = new KeyStore(kek, undefined, (taskId, w) => deriveTaskKey(o.rootKeyHex, taskId, w), { roles: 'b', deterministic: true });
  const core = new VerifierCore(store, o.chain ?? createRealChainView(), { requirePolicyAttest: true, policy: o.policy ?? createFinalizedPolicyClient(), now: o.now });
  const app = createVerifierBApp(core, o.hmacSecret);
  const server = serve({ fetch: app.fetch, port: o.port ?? 0, hostname: process.env.HOST ?? '127.0.0.1' });
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as { port: number }).port;
  return { core, app, port, url: `http://127.0.0.1:${port}`, close: () => new Promise<void>(r => { server.close(() => r()); (server as any).closeAllConnections?.(); }) };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('apps/verifier-b/src/server.ts')) {
  try {
    // Hosted: the HMAC secret is mandatory and is NOT derived from anything shared with verifier A or the API's other secrets.
    const secret = process.env.VERIFIER_B_HMAC_SECRET;
    if (!secret && isHosted()) throw new Error('VERIFIER_B_HMAC_SECRET is required (a secret of its own, different from verifier A\'s)');
    if (!secret) console.warn('VERIFIER_B_HMAC_SECRET not set: local development only');
    const hmac = secret ?? createHash('sha256').update('local-dev-verifier-b|' + roleSigningKeyHex('verifierKeyB')).digest('hex');
    registerSecret(hmac);
    const rootB = roleSigningKeyHex('verifierKeyB'); registerSecret(rootB);
    const v = await startVerifierB({ port: Number(process.env.PORT ?? process.env.VERIFIER_B_PORT ?? 8791), rootKeyHex: rootB, hmacSecret: hmac });
    console.log('qhands verifier B listening on ' + v.url + ' (escrow key B only, no database, finalized-state reads)');
  } catch (e) { console.error(String((e as Error).message)); process.exit(2); }
}
