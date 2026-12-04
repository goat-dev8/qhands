import { resolve, dirname, basename } from 'node:path';
import { serve } from '@hono/node-server';
import { REPO_ROOT, roleSigningKeyHex, derivedSecretHex, registerSecret, StateSync, pgSql } from '@qhands/chain';
import { KeyStore, parseKek, deriveTaskKey } from './keystore.js';
import { VerifierCore, type ChainView, type VerifierOptions } from './core.js';
import { createVerifierApp } from './app.js';
import { createRealChainView } from './chain-real.js';
import { createRealPolicyClient } from './policy-real.js';
import { createRealV1Port } from './v1-real.js';

export async function startVerifier(o: { port?: number; kek: string | Buffer; hmacSecret: string; keyFile?: string; chain?: ChainView; opts?: VerifierOptions; derive?: ConstructorParameters<typeof KeyStore>[2] }) {
  const kek = typeof o.kek === 'string' ? parseKek(o.kek) : o.kek;
  const core = new VerifierCore(new KeyStore(kek, o.keyFile, o.derive), o.chain ?? createRealChainView(), o.opts);
  const app = createVerifierApp(core, o.hmacSecret);
  const server = serve({ fetch: app.fetch, port: o.port ?? 0, hostname: process.env.HOST ?? '127.0.0.1' });
  if (!server.listening) await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as { port: number }).port;
  return { core, app, port, url: `http://127.0.0.1:${port}`, close: () => new Promise<void>(r => { server.close(() => r()); (server as any).closeAllConnections?.(); }) };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('apps/verifier/src/server.ts')) {
  // Everything derives from the single gowe seed unless an environment variable overrides it.
  // Hosted (QHANDS_HOSTED=1): the seed is not on this machine, so the HMAC secret, the KEK and the two verifier role keys must all come from the environment.
  const secret = process.env.VERIFIER_HMAC_SECRET ?? derivedSecretHex('verifier-hmac');
  const kek = process.env.VERIFIER_KEK ?? derivedSecretHex('verifier-kek');
  registerSecret(secret); registerSecret(kek);
  try {
    const keyFile = process.env.VERIFIER_KEY_FILE ?? resolve(REPO_ROOT, 'data/verifier-keys.private.json');
    // hosted: the encrypted key file and the first-decision record live in Postgres, so a sleep or redeploy cannot change what the verifier already decided
    let sync: StateSync | undefined;
    if (process.env.DATABASE_URL) {
      const url = process.env.DATABASE_URL; registerSecret(url);
      sync = new StateSync(await pgSql(url), 'verifier', parseKek(kek), dirname(keyFile), [basename(keyFile)]);
      await sync.init(); console.log('verifier state restored from Postgres:', (await sync.restore()).join(',') || '(nothing yet)'); sync.onFlush = n => console.log('verifier state saved to Postgres:', n.join(',')); sync.start(5_000);
      for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { void sync!.stop().finally(() => process.exit(0)); });
    }
    const rootA = roleSigningKeyHex('verifierKeyA'), rootB = roleSigningKeyHex('verifierKeyB'); registerSecret(rootA); registerSecret(rootB);
    const v = await startVerifier({
      port: Number(process.env.PORT ?? process.env.VERIFIER_PORT ?? 8790), kek, hmacSecret: secret, derive: (taskId, w) => deriveTaskKey(w === 'a' ? rootA : rootB, taskId, w),
      keyFile,
      opts: { requirePolicyAttest: process.env.VERIFIER_REQUIRE_POLICY_ATTEST !== '0', policy: createRealPolicyClient(), v1: createRealV1Port(), allowDevWorkerRecords: process.env.VERIFIER_ALLOW_DEV_RECORDS !== '0' },
    });
    void sync;
    console.log('hands verifier listening on ' + v.url + ' (keys encrypted at rest, KEK from env)');
  } catch (e) { console.error(String((e as Error).message)); process.exit(2); }
}
