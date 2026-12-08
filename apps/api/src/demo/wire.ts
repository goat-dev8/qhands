import { resolve } from 'node:path';
import { REPO_ROOT, roleAddress, roleSigner, signControl, roleSigningKeyHex, signDigestHex, defaultConfig, safeErr, HOSTED_CONTROL_ROLE } from '@qhands/chain';
import { DevVerifier } from '../dev-verifier.js';
import { loadOrCreateServiceKeys } from '../service-keys.js';
import type { Hands } from '../service.js';
import { DemoService } from './demo.js';
import { FactoryClient } from '../factory-client.js';
import { createRealAttackPort, createRealAttackPortV2, createRealAttackPortV3 } from './attack-real.js';
import { EvidenceStore } from './evidence.js';
import type { DemoRouteDeps } from './routes.js';
import { getAccountState } from '@qhands/chain';
import { readFileSync } from 'node:fs';

/** Builds the demo, attack, evidence and node-read dependencies for the real (testnet) runtime. Returns a reason instead of throwing when demo cannot be enabled. */
export async function createDemoDeps(hands: Hands, o: { dataDir?: string } = {}): Promise<DemoRouteDeps & { demoDisabledReason?: string }> {
  const evidence = new EvidenceStore(resolve(REPO_ROOT, 'evidence'), resolve(REPO_ROOT, 'README.md'));
  const base: DemoRouteDeps = { evidence, accountState: getAccountState };
  if (process.env.HANDS_DEMO === '0') return { ...base, demoDisabledReason: 'HANDS_DEMO=0' };
  try {
    // All TEAM DEMO accounts are derived from the team seed (config roles). Nothing is read from the previous owner's files.
    const agentAccount = await roleAddress('agent');
    const workerAccount = await roleAddress('demoWorker1');
    const attackChain = { ...createRealAttackPort({ dataDir: o.dataDir ?? defaultConfig().dataDir, recipient: agentAccount }), v2: createRealAttackPortV2({ dataDir: o.dataDir ?? defaultConfig().dataDir, recipient: agentAccount, ...(process.env.FACTORY_URL ? { factory: new FactoryClient(process.env.FACTORY_URL, process.env.FACTORY_HMAC_SECRET ?? '') } : {}) }), v3: createRealAttackPortV3({ dataDir: o.dataDir ?? defaultConfig().dataDir, recipient: agentAccount, ...(process.env.FACTORY_URL ? { factory: new FactoryClient(process.env.FACTORY_URL, process.env.FACTORY_HMAC_SECRET ?? '') } : {}) }) };
    const agentToken = process.env.QHANDS_AGENT_TOKEN ?? deployedAgentToken();
    if (!agentToken) return { ...base, attackChain, demoDisabledReason: "BLOCKED-ON-REGISTRATION: the QHands agent token is not registered yet (waits for the user's yes), so the live demo loop cannot pass the agent gate" };
    if (hands.workers instanceof DevVerifier) hands.workers.add(workerAccount);
    const sk = roleSigningKeyHex('agent');
    // control of the agent token (control proof and post_task) is signed by the registry agentWallet, not the owner; the agent role funds the escrow
    const controlKey = roleSigningKeyHex(HOSTED_CONTROL_ROLE); const controlAcct = await roleAddress(HOSTED_CONTROL_ROLE);
    const hybridKeys = loadOrCreateServiceKeys(resolve(REPO_ROOT, 'data/gowe/agent-keys.private.json'));
    const demo = new DemoService(hands, { agentToken, agentAccount, workerAccount, signFunding: d => signDigestHex(d, sk), hybridKeys,
      control: { account: controlAcct, sign: m => signControl(controlAcct, m, [roleSigner(HOSTED_CONTROL_ROLE)]) as never, signDigest: d => signDigestHex(d, controlKey) }, workerAccountKey: roleSigningKeyHex('demoWorker1') });
    return { ...base, demo, attackChain };
  } catch (e) { return { ...base, demoDisabledReason: safeErr(e) }; }
}

export function deployedAgentToken(): string {
  try { return JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8')).agentToken ?? ''; } catch { return ''; }
}
