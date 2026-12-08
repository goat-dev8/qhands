/**
 * `qhands-verify claims --network mainnet --dry`: for every claim, whether it would pass on Concordium MAINNET today and what would need a
 * deploy first. Read-only: a few public reads (registry and CIS-8 instances, the official badge check); no keys, no writes, nothing sent.
 */
import { isNetworkError, BADGE_REST, NETWORKS, tokenAddress, type ChainReader } from './chain.js';
import { DEPLOYMENT, type Http } from './claims.js';

export type MainnetVerdict = 'PASS' | 'FAIL' | 'NEEDS DEPLOY' | 'UNKNOWN';
export interface MainnetRow { id: string; check: string; mainnet: MainnetVerdict; why: string }

const NEEDS: [string, string, string][] = [
  ['L1', 'API reports its network', 'the hosted API runs on testnet; a mainnet API needs its own deploy and configuration'],
  ['L2', 'web app reaches the API', 'same web app; it would point at the mainnet API after that deploy'],
  ['L3', 'verifier A refuses unsigned requests', 'needs a mainnet verifier A with its own escrow key'],
  ['L4', 'escrow factory refuses unsigned requests', 'needs a mainnet escrow factory and a funded sponsor account'],
  ['L5', 'daily spend guard', 'needs the mainnet API deploy'],
  ['L7', `policy contract ${DEPLOYMENT.policyPrevious}`, 'qhands_policy is not deployed on mainnet (module deploy + init needed)'],
  ['L7b', `A2A policy contract ${DEPLOYMENT.policy}`, 'qhands_policy is not deployed on mainnet'],
  ['L8', 'hosted release on chain', 'needs a mainnet policy contract, a mainnet PLT instead of EUDemo, and a verified worker'],
  ['L9', 'distinct escrow per task', 'needs mainnet tasks'],
  ['L10', 'no-show refund chain', 'needs a mainnet policy contract and a funded escrow'],
  ['L11', 'x402 services answer 402', 'needs the mainnet API and facilitator deploy'],
  ['L12', 'hosted MCP tools', 'needs the mainnet API deploy'],
  ['L13', 'agent-to-agent x402 payments', 'needs mainnet PLT payments between two registered agents'],
  ['L14', 'Verify & Access proofs', 'needs real identities from a mainnet identity provider instead of the testnet one'],
  ['L15', 'custody v2 attack escrow', 'needs a mainnet escrow (custody v2 is superseded by v3)'],
  ['L16', 'self-custody run', 'needs a mainnet run'],
  ['L17', 'payer holds 0 CCD', 'needs a mainnet payer account (a mainnet account needs a verified identity)'],
  ['L18', 'verifier B refuses unsigned requests', 'needs a mainnet verifier B'],
  ['L19', 'custody v3 attack escrow', 'needs a mainnet custody v3 escrow'],
  ['L20', 'custody v3 hosted release', 'needs a mainnet custody v3 release'],
];

export async function mainnetDry(chain: ChainReader, http: Http): Promise<MainnetRow[]> {
  const net = NETWORKS.mainnet; const rows: MainnetRow[] = [];
  for (const [id, contract, label] of [['M1', net.registry, 'CIS-8004 agent registry'], ['M2', net.cis8, 'CIS-8 key binding']] as const) {
    try { const i = await chain.instance(contract); rows.push({ id, check: `${label} ${contract} exists on mainnet`, mainnet: i.exists ? 'PASS' : 'FAIL', why: i.exists ? `instance ${i.name ?? ''}`.trim() : 'no such instance' }); }
    catch (e) { rows.push({ id, check: `${label} ${contract} exists on mainnet`, mainnet: 'UNKNOWN', why: isNetworkError(e) ? 'mainnet node not reachable' : String((e as Error).message).slice(0, 100) }); }
  }
  const address = tokenAddress(DEPLOYMENT.agentToken, 10082);
  try {
    const r = await http(`${BADGE_REST}/v1/check-badge/${address}?network=mainnet`);
    const j = r.json; const mismatch = j && j.network !== 'mainnet';
    if (r.status === 200 && j && !mismatch && !String(j.agent_uri ?? '').startsWith('https://qhands.vercel.app/')) {
      rows.push({ id: 'L6', check: `agent ${DEPLOYMENT.agentToken} badge on mainnet (official badge check)`, mainnet: 'FAIL', why: `mainnet token ${DEPLOYMENT.agentToken} is another registrant's agent: QHands is not registered on mainnet (registration needed)` });
      j.__done = true;
    }
    if (!j?.__done) rows.push({ id: 'L6', check: `agent ${DEPLOYMENT.agentToken} badge on mainnet (official badge check; a network mismatch is a failure)`, mainnet: r.status === 200 && j?.badge_valid === true && !mismatch && (j.issues ?? []).length === 0 ? 'PASS' : 'FAIL',
      why: r.status !== 200 ? `badge check answered ${r.status}: not registered on mainnet` : mismatch ? `answered for ${j.network}, not mainnet` : j?.badge_valid ? 'valid' : `invalid: ${(j?.issues ?? []).map((i: any) => i.message).join('; ').slice(0, 100)}` });
  } catch (e) { rows.push({ id: 'L6', check: `agent ${DEPLOYMENT.agentToken} badge on mainnet`, mainnet: 'UNKNOWN', why: String((e as Error).message).slice(0, 100) }); }
  for (const [id, check, why] of NEEDS) rows.push({ id, check, mainnet: 'NEEDS DEPLOY', why });
  return rows;
}
