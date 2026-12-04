/**
 * Anchors a card that is already served from our domain on an EXISTING agent token: owner-key setAgentURI(agent_uri, metadata_hash)
 * in one transaction (zero-gap: new versioned URL + hash together). Card update only; it never registers anything.
 *   pnpm tsx scripts/set-agent-card.ts 1716 https://qhands.vercel.app/.well-known/agent-card.json apps/web/public/.well-known/agent-card.json owner
 * Refuses unless the SERVED bytes hash to the committed file. Writes evidence with the badge checks.
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigner, safeErr, CIS8004_SCHEMA_B64, REGISTRY, readAgent, tokenIdBytes, accountSignerFrom, checkBadge, tokenAddress, EXPLORER_TX } from '@qhands/chain';
import { PQ_KEY_METADATA } from './lib/agent-card.js';

const [TOKEN, CARD_URL, FILE, ROLE_ARG] = process.argv.slice(2);
const ROLE = ROLE_ARG as Parameters<typeof roleSigner>[0];
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const bi = (_k: string, v: any) => typeof v === 'bigint' ? String(v) : v;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
const schemaBuf = Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer;
const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex);
async function call(c: ReturnType<typeof getClient>, owner: string, entry: string, value: any) {
  const method = sdk.ReceiveName.fromStringUnchecked(`CIS-8004.${entry}`);
  const param: any = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked(entry), value, schemaBuf, undefined as any);
  const dry: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter: param, energy: sdk.Energy.create(100000n) });
  if (dry.tag !== 'success') throw new Error(`${entry} dry-run failed: ` + JSON.stringify(dry.reason, bi).slice(0, 200));
  const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(owner));
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: contract, receiveName: method, message: param }, sdk.Energy.create(BigInt(Math.ceil(Number(dry.usedEnergy) * 1.5) + 500)))
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(owner), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
  const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner(ROLE)])) as any));
  await c.waitForTransactionFinalization(h, 180_000);
  const item: any = await c.getBlockItemStatus(h); const sum = item.outcome?.summary ?? {};
  if (sum.rejectReason || item.status !== 'finalized') throw new Error(`${entry} rejected: ` + JSON.stringify(sum.rejectReason ?? item.status, bi).slice(0, 200));
  return { label: entry, hash: h.toString(), explorer: EXPLORER_TX(h.toString()), costMicroCcd: String(sum.cost?.microCcdAmount ?? sum.cost ?? '') };
}

try {
  if (!TOKEN || !CARD_URL || !FILE || !ROLE) { console.error('usage: set-agent-card.ts <token> <url> <file> <ownerRole>'); process.exit(2); }
  const local = readFileSync(resolve(REPO_ROOT, FILE)); const want = sha(local);
  const res = await fetch(CARD_URL, { redirect: 'error' }); const served = Buffer.from(await res.arrayBuffer());
  if (res.status !== 200 || sha(served) !== want) throw new Error(`served card (${res.status}) does not hash to ${want}: refusing`);
  const rb = await readAgent(TOKEN); if (!rb.ok || !rb.value) throw new Error('cannot read token');
  const owner = await roleAddress(ROLE); if (rb.value.ownerAccount !== owner) throw new Error('role is not the token owner');
  const before = { agentUri: rb.value.agentUri, metadataHashHex: rb.value.metadataHashHex };
  const txs: any[] = [];
  if (!(rb.value.agentUri === CARD_URL && rb.value.metadataHashHex === want))
    txs.push(await call(getClient(), owner, 'setAgentURI', { token_id: tokenIdBytes(TOKEN).toString('hex'), agent_uri: { Some: [CARD_URL] }, metadata_hash: { Some: [[...Buffer.from(want, 'hex')]] } }));
  let local_ = await checkBadge(TOKEN, { pqKeyMetadataKey: PQ_KEY_METADATA });
  for (let i = 0; i < 5 && local_.state === 'unknown'; i++) { await sleep(2000 * 2 ** i); local_ = await checkBadge(TOKEN, { pqKeyMetadataKey: PQ_KEY_METADATA }); }
  let hosted: any = { state: 'unknown' };
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`https://agent-registry-mcp.concordium.com/v1/check-badge/${tokenAddress(TOKEN)}?network=testnet`);
    if (r.status === 429 || r.status >= 500) { hosted = { state: 'unknown', httpStatus: r.status }; await sleep(3000 * 2 ** i); continue; }
    hosted = { httpStatus: r.status, body: await r.json() }; break;
  }
  const ev = { network: 'concordium-testnet', label: `card update of existing agent token ${TOKEN} (not a registration)`, token: TOKEN, owner, cardUrl: CARD_URL, cardSha256: want, before, txs, badgeFromChain: { state: local_.state, reason: local_.reason }, badgeHosted: hosted, agentFinal: (await readAgent(TOKEN) as any).value };
  const evFile = resolve(REPO_ROOT, `evidence/set-agent-card-${TOKEN}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(evFile, JSON.stringify(ev, bi, 1));
  console.log(JSON.stringify({ txs, badgeFromChain: local_.state, hostedValid: hosted.body?.badge_valid, hostedIssues: hosted.body?.issues, evidence: evFile }, bi, 1));
  process.exit(local_.state === 'valid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
