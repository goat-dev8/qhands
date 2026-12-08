import { createHmac } from 'node:crypto';
import { addressForCredNumber, accountKeyHex, isHosted, seedKeySigner } from './accounts.js';
import { defaultConfig } from './config.js';
import type { KeySigner } from './keys.js';

/**
 * QHands account roles. Every role is derived from the single gowe seed (identity 0 of the testnet identity provider 0).
 * Credential numbers are fixed per role so any machine with the seed derives the same addresses. The escrow allocator starts at
 * ESCROW_CRED_START, so roles 0..19 are never handed out as task escrows.
 * Addresses are public and documented in the README; keys are never printed.
 */
export const IDENTITY = 0;
export const ESCROW_CRED_START = 20;

export const ROLE_CRED = {
  /** gowe's own wallet account: owner of the QHands agent token (registration is pending the user's yes) */
  owner: 0,
  /** pays fees of agent and worker transactions (sponsored transactions) */
  sponsor: 1,
  /** qhands_policy admin: pause, set_verifier */
  policyAdmin: 2,
  /** qhands_policy verifier: record_worker, attest_release, attest_refund */
  policyVerifier: 3,
  /** the agent's funding and controlling account (hires, funds escrows, signs control proofs) */
  agent: 4,
  /** pays for receipt / history-root anchors (RegisterData) */
  anchor: 5,
  /** TEAM DEMO workers (labelled as demo, never presented as verified humans) */
  demoWorker1: 6,
  demoWorker2: 7,
  /** the two verifier escrow keys (signing keys only; no account is created for them) */
  verifierKeyA: 8,
  verifierKeyB: 9,
  /** the agent's separate PAYMENT WALLET (CIS-8004 agentWallet of token 1716): receives what the agent earns, apart from the owner (identity) and the signing key */
  agentPay: 10,
  /** TEAM reference worker-agent (apps/worker-agent): owner of its own CIS-8004 token. Credential numbers 10 and 11 are taken by the hosting branch. */
  workerAgentOwner: 12,
  /** TEAM reference worker-agent: payment wallet that receives x402 payments (separate from its owner) */
  workerAgentPay: 13,
} as const;
export type RoleName = keyof typeof ROLE_CRED;

export const ROLES = Object.keys(ROLE_CRED) as RoleName[];
/** roles that are real on-chain accounts (verifier key roles are bare keys) */
export const ACCOUNT_ROLES = ROLES.filter(r => r !== 'verifierKeyA' && r !== 'verifierKeyB');

export async function roleAddress(role: RoleName): Promise<string> { return (await addressForCredNumber(IDENTITY, ROLE_CRED[role])).address; }
export function roleSigner(role: RoleName): KeySigner { return seedKeySigner(IDENTITY, ROLE_CRED[role]); }
export function roleSigningKeyHex(role: RoleName): string { return accountKeyHex(IDENTITY, ROLE_CRED[role]); }
/** account-key addressing for any seed-derived credential number */
export const credAddress = (cred: number) => addressForCredNumber(IDENTITY, cred);
export const credSigner = (cred: number) => seedKeySigner(IDENTITY, cred);
export const credSigningKeyHex = (cred: number) => accountKeyHex(IDENTITY, cred);
export const factoryIdentity = () => defaultConfig().factoryIdentity;

/** A secret derived from the gowe seed for infrastructure that needs one (verifier KEK, verifier HMAC). Env variables override it. Never printed. */
export function derivedSecretHex(label: string): string {
  if (isHosted()) throw new Error(`hosted service: set the environment variable for "${label}" (it is not derived from the seed here)`);
  return createHmac('sha256', Buffer.from(roleSigningKeyHex('owner'), 'hex')).update('qhands-derived-secret|' + label).digest('hex');
}

/**
 * The account hosted services use to prove control of the agent token and to send post_task: the registry agentWallet of the agent
 * (role agentPay, credential 10). The policy contract and the API both accept the agentWallet as a controller, so the hosted services
 * never need the owner key. Funding stays with the `agent` role (credential 4).
 */
export const HOSTED_CONTROL_ROLE = 'agentPay' as const satisfies RoleName;

/** Environment variables that would hand a hosted service the owner key or the seed. */
export function ownerSecretVariables(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env).filter(k => env[k] !== undefined && env[k] !== '' && (k === `QHANDS_CRED_KEY_${ROLE_CRED.owner}` || k === 'HANDS_ENV_PATH' || /seed|mnemonic/i.test(k))).sort();
}

/**
 * With QHANDS_HOSTED_NO_OWNER_KEY=1 a hosted service refuses to boot while the owner key or any seed variable is present.
 * Only variable names are reported, never values.
 */
export function assertHostedNoOwnerKey(env: NodeJS.ProcessEnv = process.env): void {
  if (env.QHANDS_HOSTED_NO_OWNER_KEY !== '1') return;
  const found = ownerSecretVariables(env);
  if (found.length) throw new Error(`QHANDS_HOSTED_NO_OWNER_KEY=1 is set but the environment still carries the owner key or a seed variable (${found.join(', ')}); remove them and restart`);
}
