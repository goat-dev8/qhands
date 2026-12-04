/**
 * QHands agent registration in the CIS-8004 registry <12802,0>.
 *   pnpm register-agent:dry-run                 dry-run only (default): nothing is sent
 *   pnpm tsx scripts/register-agent.ts --send   dry-run first, then sends `register` from gowe's `owner` role ONLY if the dry-run succeeded
 * register(initial_metadata = [ "qhands.pq_key_sha256" -> sha256(ML-DSA-65 public key of the agent) ]).
 * After finalization: reads the token id from the event log, reads the token back (owner, status, metadata key), writes
 * evidence/register-agent-<ts>.json, sets agentToken in config/deployment.json and writes the agent card to data/gowe/agent-card.json.
 * Approved by the user ("Yes, register it"): this registers the agent and nothing else (no setAgentURI here; see set-agent-uri.ts).
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { REPO_ROOT, getClient, getAccountState, roleAddress, roleSigner, safeErr, CIS8004_SCHEMA_B64, REGISTRY, REGISTRY_CAIP, readAgent, readMetadataValue, tokenAddress, accountSignerFrom, EXPLORER_TX } from '@qhands/chain';
import { generateHybridKeys, pqKeyHash } from '@qhands/receipt';

export const PQ_KEY_METADATA = 'qhands.pq_key_sha256';
const send = process.argv.includes('--send');
const keyFile = resolve(REPO_ROOT, 'data/gowe/agent-keys.private.json');
const toHex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const micro = (v: any) => String(v?.microCcdAmount ?? v ?? '0');

/** The agent card (ERC-8004 registration-v1 shape plus the concordium-badge extension). Stable key order, LF only, one trailing newline. */
export function buildAgentCard(o: { token: string; owner: string; pqKeyHash: string; registry?: string }): string {
  const net = REGISTRY_CAIP.split(':')[1]; // testnet genesis prefix of the CAIP-2 chain id
  const tokenAddr = `ccd:${net}/cis-2:${tokenAddress(o.token)}`;
  const card = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'QHands',
    description: 'Human hands for AI agents. Hires a verified human for a physical-world check via MCP; the wage is escrowed on Concordium testnet (4-key account, threshold 3, qhands_policy attestation) and the proof is post-quantum sealed. Testnet only.',
    capabilities: { extensions: [{ uri: 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1', description: 'Verified by Concordium badge: on-chain agent identity in a CIS-8004 registry', required: false, params: { tokenAddress: tokenAddr, owner: { account: `ccd:${net}:${o.owner}` }, contracts: { cis8004: REGISTRY_CAIP }, verify: 'Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status=Active + card SHA-256 == metadata_hash.' } }]  },
    pq: { scheme: 'ML-DSA-65', publicKeySha256: o.pqKeyHash, metadataKey: PQ_KEY_METADATA },
    services: [],
    supportedTrust: ['concordium-id-backed'],
  };
  return JSON.stringify(card, null, 2) + '\n';
}

try {
  if (!existsSync(keyFile)) {
    const k = generateHybridKeys(); mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, JSON.stringify({ ed: { sk: toHex(k.ed25519.secretKey), pk: toHex(k.ed25519.publicKey) }, pq: { sk: toHex(k.mldsa65.secretKey), pk: toHex(k.mldsa65.publicKey) } }));
  }
  const keys = JSON.parse(readFileSync(keyFile, 'utf8'));
  const pqHash = pqKeyHash(Buffer.from(keys.pq.pk, 'hex'));
  const owner = await roleAddress('owner');
  const value = { agent_uri: { None: [] }, metadata_hash: { None: [] }, external_reference: { None: [] }, initial_metadata: [{ key: PQ_KEY_METADATA, value: [...Buffer.from(pqHash, 'utf8')] }] };
  const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
  const schemaBuf = Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer;
  const param = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('register'), value, schemaBuf, undefined as any);
  const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex);
  const method = sdk.ReceiveName.fromStringUnchecked('CIS-8004.register');
  const c = getClient();
  const r: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter: param, energy: sdk.Energy.create(100000n) });
  const dry = { tag: r.tag, usedEnergy: String(r.usedEnergy), reason: r.tag === 'failure' ? r.reason : undefined, returnValueHex: r.returnValue ? Buffer.from(r.returnValue.buffer).toString('hex') : null };
  console.log(JSON.stringify({ mode: send ? 'SEND (dry-run first)' : 'DRY-RUN ONLY (nothing sent)', registry: REGISTRY_CAIP, owner, agentPqKeySha256: pqHash, dryRun: dry }, (_k, v) => typeof v === 'bigint' ? String(v) : v, 1));
  if (!send) process.exit(0);
  if (r.tag !== 'success') { console.error('dry-run failed, refusing to send'); process.exit(1); }

  const energy = sdk.Energy.create(BigInt(Math.ceil(Number(r.usedEnergy) * 1.5) + 500));
  const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(owner));
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: contract, receiveName: method, message: param as any }, energy)
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(owner), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
  const signed = await sdk.Transaction.sign(tx as any, accountSignerFrom([await roleSigner('owner')]));
  const h = await c.sendTransaction(sdk.Transaction.finalize(signed as any));
  const txHash = h.toString();
  console.log('sent', txHash); await c.waitForTransactionFinalization(h, 180_000);
  const item: any = await c.getBlockItemStatus(h);
  const sum = item.outcome?.summary ?? {};
  if (sum.rejectReason || item.status !== 'finalized') { console.error('register rejected', JSON.stringify(sum.rejectReason ?? item.status, (_k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 300)); process.exit(1); }
  const upd = [...(sum.events ?? [])].reverse().find((e: any) => e?.tag === 'Updated' && String(e.address?.index) === String(REGISTRY.index));
  const logs: string[] = (upd?.events ?? []).map((e: any) => String(e?.hex ?? e));
  // token id comes from the event log: every u64-LE-looking field after the tag byte is a candidate; confirmed below by reading the token back
  const candidates = new Set<string>();
  for (const l of logs) { const b = Buffer.from(l, 'hex'); for (let o = 0; o + 8 <= b.length; o++) { const v = b.readBigUInt64LE(o); if (v > 0n && v < 100_000_000n) candidates.add(v.toString()); } }
  let token: string | null = null; let readback: any = null;
  for (const t of [...candidates].sort((a, b) => Number(b) - Number(a))) {
    const a = await readAgent(t);
    if (a.ok && a.value && a.value.ownerAccount === owner) { const m = await readMetadataValue(t, PQ_KEY_METADATA); if (m.ok && m.value === pqHash) { token = t; readback = { agent: a.value, metadata: { [PQ_KEY_METADATA]: m.value } }; break; } }
  }
  if (!token) { console.error('token id not confirmed by readback; event logs:', logs); process.exit(1); }
  const cost = micro(sum.cost);
  const ok = readback.agent.status === 'Active' && readback.agent.ownerAccount === owner && readback.metadata[PQ_KEY_METADATA] === pqHash;
  const evFile = resolve(REPO_ROOT, `evidence/register-agent-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(evFile, JSON.stringify({ network: 'concordium-testnet', registry: REGISTRY_CAIP, txHash, explorer: EXPLORER_TX(txHash), tokenId: token, costMicroCcd: cost, eventLogsHex: logs, readback, checks: { ownerIsGoweOwner: readback.agent.ownerAccount === owner, statusActive: readback.agent.status === 'Active', pqKeyMetadataEqualsHash: readback.metadata[PQ_KEY_METADATA] === pqHash }, pass: ok }, null, 1));
  const depFile = resolve(REPO_ROOT, 'config/deployment.json');
  const dep = JSON.parse(readFileSync(depFile, 'utf8')); dep.agentToken = token; dep.txs = [...(dep.txs ?? []), { label: 'register_agent', hash: txHash, costMicroCcd: cost }];
  writeFileSync(depFile, JSON.stringify(dep, null, 2) + '\n');
  const card = buildAgentCard({ token, owner, pqKeyHash: pqHash });
  const cardPath = resolve(REPO_ROOT, 'data/gowe/agent-card.json'); writeFileSync(cardPath, card, { encoding: 'utf8' });
  console.log(JSON.stringify({ registered: ok, txHash, tokenId: token, costMicroCcd: cost, evidence: evFile, cardPath, cardSha256: createHash('sha256').update(card).digest('hex') }, null, 1));
  void getAccountState;
  process.exit(ok ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
