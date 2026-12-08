/** `qhands-verify registry`: one agent token in the CIS-8004 registry, read from the contract and from the official badge check, compared. */
import { isNetworkError, BADGE_REST, NETWORKS, tokenAddress, parseContract, type ChainReader, type Network } from './chain.js';
import { badgeServiceHiccup, type Http } from './claims.js';
import type { Check } from './task-chain.js';

export interface RegistryResult { token: string; network: Network; registry: string; address: string; checks: Check[]; verdict: 'valid' | 'invalid' | 'unknown'; wallet: string | null }

export async function registryCheck(token: string, network: Network, chain: ChainReader, http: Http): Promise<RegistryResult> {
  if (!/^\d{1,19}$/.test(token)) throw new Error(`token must be a decimal registry token id, got "${token}"`);
  const net = NETWORKS[network]; const address = tokenAddress(token, Number(parseContract(net.registry).index));
  const checks: Check[] = []; let wallet: string | null = null; let unknown = false;
  let rest: any = null;
  try {
    const r = await http(`${BADGE_REST}/v1/check-badge/${address}?network=${network}`);
    if (r.status === 200 && r.json && badgeServiceHiccup(r.json)) { unknown = true; checks.push({ name: 'official badge check answers', ok: true, skip: 'the badge service could not read the chain (its own RPC failed)' }); }
    else if (r.status === 200 && r.json) rest = r.json; else checks.push({ name: 'official badge check answers', ok: false, detail: `HTTP ${r.status}` });
  } catch (e) { if (!isNetworkError(e) && !/no usable answer/.test(String((e as Error).message))) throw e; unknown = true; checks.push({ name: 'official badge check answers', ok: true, skip: 'not reachable' }); }
  if (rest) {
    checks.push({ name: `badge check answered for ${network} (a mismatch is a failure)`, ok: rest.network === network, detail: `answered for ${rest.network}` });
    checks.push({ name: 'badge check: token address matches', ok: rest.token_address === address });
    checks.push({ name: `badge check: expected registry is ${net.registry}`, ok: `<${rest.expected?.contracts?.cis8004}>` === net.registry, detail: rest.expected?.contracts?.cis8004 });
    checks.push({ name: 'badge check: badge_valid with no issues', ok: rest.badge_valid === true && (rest.issues ?? []).length === 0, detail: (rest.issues ?? []).map((i: any) => i.field ?? i.message).join(', ').slice(0, 120) || undefined });
  }
  try {
    const a = await chain.agentOf(net.registry, token);
    checks.push({ name: `registry ${net.registry}: token ${token} exists and is Active`, ok: !!a && a.status === 'Active', detail: a ? a.status : 'no such token' });
    if (a) {
      wallet = a.agentWallet;
      checks.push({ name: 'wallet binding: the token names an agent wallet', ok: !!a.agentWallet, detail: a.agentWallet ? `${a.agentWallet.slice(0, 8)}…` : 'none' });
      if (rest && rest.network === network) {
        checks.push({ name: 'registry owner = badge check owner', ok: a.ownerAccount === rest.on_chain?.owner_account });
        checks.push({ name: 'registry agent URI = badge check URI', ok: a.agentUri === rest.on_chain?.agent_uri });
        checks.push({ name: 'registry metadata hash = sha256 of the served card', ok: !!a.metadataHashHex && a.metadataHashHex === rest.card_sha256 });
      }
    }
  } catch (e) { if (!isNetworkError(e)) throw e; unknown = true; checks.push({ name: `registry ${net.registry} read`, ok: true, skip: 'node not reachable' }); }
  const failed = checks.some(c => !c.ok);
  return { token, network, registry: net.registry, address, checks, wallet, verdict: failed ? 'invalid' : unknown && !rest ? 'unknown' : 'valid' };
}

/** `registry --sample`: token ids and verdicts only (no accounts, no URIs). */
export function sampleJson(results: RegistryResult[], now = new Date()) {
  return { tool: 'qhands-verify registry --sample', network: results[0]?.network ?? 'testnet', registry: results[0]?.registry, checkedAt: now.toISOString(),
    results: results.map(r => ({ token: r.token, verdict: r.verdict, failed: r.checks.filter(c => !c.ok).map(c => c.name) })) };
}
