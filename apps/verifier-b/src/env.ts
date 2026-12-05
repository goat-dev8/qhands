import { createHash } from 'node:crypto';
import { roleSigningKeyHex, registerSecret, isHosted } from '@qhands/chain';
import { KeyStore, VerifierCore, deriveTaskKey, createRealChainView, type ChainView, type PolicyClient } from '@qhands/verifier';
import { createVerifierBApp, type ProbeFn } from './app.js';
import { createFinalizedPolicyClient } from './policy-final.js';

/**
 * Verifier B core and app. It derives its per-task escrow key from ONE root key (credential 9 of the team identity, QHANDS_CRED_KEY_9 on the host) and
 * keeps nothing on disk and no database: the key of a task is re-derived on demand and the escrow on chain must hold exactly that key at index 3.
 * "Never both directions" is enforced by the contract itself (a task is Released or Refunded, never both), which B reads before signing.
 */
export function buildVerifierB(o: { rootKeyHex: string; hmacSecret: string; chain?: ChainView; policy?: PolicyClient; now?: () => Date; probe?: ProbeFn }) {
  const kek = createHash('sha256').update('qhands-verifier-b-kek|' + o.rootKeyHex).digest();
  const store = new KeyStore(kek, undefined, (taskId, w) => deriveTaskKey(o.rootKeyHex, taskId, w), { roles: 'b', deterministic: true });
  const core = new VerifierCore(store, o.chain ?? createRealChainView(), { requirePolicyAttest: true, policy: o.policy ?? createFinalizedPolicyClient(), now: o.now });
  return { core, app: createVerifierBApp(core, o.hmacSecret, { probe: o.probe }) };
}

/** From the environment of the host: VERIFIER_B_HMAC_SECRET (required when hosted) and QHANDS_CRED_KEY_9 (credential 9, or derived from the seed in local development). */
export function buildVerifierBFromEnv(o: { probe?: ProbeFn } = {}) {
  const secret = process.env.VERIFIER_B_HMAC_SECRET;
  if (!secret && isHosted()) throw new Error('VERIFIER_B_HMAC_SECRET is required (a secret of its own, different from verifier A\'s)');
  const rootB = roleSigningKeyHex('verifierKeyB'); registerSecret(rootB);
  const hmac = secret ?? createHash('sha256').update('local-dev-verifier-b|' + rootB).digest('hex'); registerSecret(hmac);
  return { rootB, hmac, ...buildVerifierB({ rootKeyHex: rootB, hmacSecret: hmac, probe: o.probe }) };
}
