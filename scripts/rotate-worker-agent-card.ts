/**
 * Worker-agent 1722 key rotation (owner decision P0-4 option B): NEW attestation keys, a NEW rich card revision served from
 * our own domain, and two owner-key transactions on CIS-8004 <12802,0>: setMetadata(qhands.pq_key_sha256) then setAgentURI.
 * This updates the existing token's card; it does not register anything.
 *   pnpm tsx scripts/rotate-worker-agent-card.ts --build <keys-file>   write apps/web/public/agents/1722/agent-card-v2.json (no tx)
 *   pnpm tsx scripts/rotate-worker-agent-card.ts --send  <keys-file>   check the SERVED bytes, dry-run, send both txs, badge checks, evidence
 * Private keys are read from the 600-perm file and never printed; only public keys / hashes are used here.
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigner, safeErr, CIS8004_SCHEMA_B64, REGISTRY, readAgent, readMetadataValue, tokenIdBytes, accountSignerFrom, checkBadge, tokenAddress, EXPLORER_TX } from '@qhands/chain';
import { pqKeyHash } from '@qhands/receipt';
import { buildRichCard, PQ_KEY_METADATA } from './lib/agent-card.js';

const TOKEN = '1722';
const CARD_PATH = 'agents/1722/agent-card-v2.json';
export const CARD_URL = `https://qhands.vercel.app/${CARD_PATH}`;
const API = 'https://qhands-api.onrender.com/x402/worker';
const mode = process.argv[2], keyFile = process.argv[3];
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
  const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner('workerAgentOwner')])) as any));
  await c.waitForTransactionFinalization(h, 180_000);
  const item: any = await c.getBlockItemStatus(h); const sum = item.outcome?.summary ?? {};
  if (sum.rejectReason || item.status !== 'finalized') throw new Error(`${entry} rejected: ` + JSON.stringify(sum.rejectReason ?? item.status, bi).slice(0, 200));
  return { label: entry, hash: h.toString(), explorer: EXPLORER_TX(h.toString()), costMicroCcd: String(sum.cost?.microCcdAmount ?? sum.cost ?? '') };
}

try {
  if (!keyFile || !['--build', '--send'].includes(mode)) { console.error('usage: --build|--send <keys-file>'); process.exit(2); }
  const k = JSON.parse(readFileSync(keyFile, 'utf8'));
  const pqHash = pqKeyHash(Buffer.from(k.pq.pk, 'hex'));
  const rb = await readAgent(TOKEN); if (!rb.ok || !rb.value) throw new Error('cannot read token 1722');
  const owner = rb.value.ownerAccount, payTo = await roleAddress('workerAgentPay');
  if (owner !== await roleAddress('workerAgentOwner')) throw new Error('token owner is not the workerAgentOwner role');
  const card = buildRichCard({
    token: TOKEN, ownerAccount: owner, agentWallet: rb.value.agentWallet ?? owner,
    name: 'QHands reference worker-agent (TEAM)',
    description: 'Reference worker-agent of the QHands project: sells one instant digital task (verify a document hash) behind an HTTP 402 endpoint. Before it accepts a payment it checks the paying agent\'s Concordium badge and controller proof; every payment carries a QHX1 task memo. Results are signed with a hybrid Ed25519 + ML-DSA-65 key whose hash is on chain. Operated by the QHands team, not a third party. Concordium testnet only.',
    services: [
      { name: 'x402', protocol: 'x402', version: '2', endpoint: `${API}/verify-document-hash`, description: 'verify-document-hash: POST { url, expectedSha256 }; HTTP 402 challenge, paid in EUDemo (test token)', priceMicro: '100000', asset: 'EUDemo' },
      { name: 'descriptor', endpoint: `${API}/.well-known/qhands-agent.json` },
      { name: 'health', endpoint: `${API}/health` },
    ],
    payTo, pqKeySha256: pqHash, attestationEd25519Pk: k.ed.pk, verifyPage: 'https://qhands.vercel.app/agents/1722',
  });
  const out = resolve(REPO_ROOT, 'apps/web/public', CARD_PATH);
  if (mode === '--build') { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, card); console.log(JSON.stringify({ wrote: out, sha256: sha(card), pqKeySha256: pqHash })); process.exit(0); }

  // --send
  const local = readFileSync(out); const want = sha(local);
  if (want !== sha(card)) throw new Error('the committed card differs from the freshly built one: rebuild first');
  const res = await fetch(CARD_URL, { redirect: 'error' }); const served = Buffer.from(await res.arrayBuffer());
  if (res.status !== 200 || sha(served) !== want) throw new Error(`served card (${res.status}) does not hash to ${want}: refusing`);
  const svc = await (await fetch(`${API}/.well-known/qhands-agent.json`)).json() as any;
  if (svc.attestationEd25519Pk !== k.ed.pk) throw new Error('the hosted worker does not run the new keys yet: refusing');
  const c = getClient(); const txs: any[] = [];
  const m = await readMetadataValue(TOKEN, PQ_KEY_METADATA);
  if (!(m.ok && m.value === pqHash)) txs.push(await call(c, owner, 'setMetadata', { token_id: tokenIdBytes(TOKEN).toString('hex'), key: PQ_KEY_METADATA, value: [...Buffer.from(pqHash, 'utf8')] }));
  const cur = await readAgent(TOKEN);
  if (!(cur.ok && cur.value?.agentUri === CARD_URL && cur.value.metadataHashHex === want))
    txs.push(await call(c, owner, 'setAgentURI', { token_id: tokenIdBytes(TOKEN).toString('hex'), agent_uri: { Some: [CARD_URL] }, metadata_hash: { Some: [[...Buffer.from(want, 'hex')]] } }));
  let local_ = await checkBadge(TOKEN, { pqKeyMetadataKey: PQ_KEY_METADATA });
  for (let i = 0; i < 5 && local_.state === 'unknown'; i++) { await sleep(2000 * 2 ** i); local_ = await checkBadge(TOKEN, { pqKeyMetadataKey: PQ_KEY_METADATA }); }
  let hosted: any = { state: 'unknown' };
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`https://agent-registry-mcp.concordium.com/v1/check-badge/${tokenAddress(TOKEN)}?network=testnet`);
    if (r.status === 429 || r.status >= 500) { hosted = { state: 'unknown', httpStatus: r.status }; await sleep(3000 * 2 ** i); continue; }
    hosted = { httpStatus: r.status, body: await r.json() }; break;
  }
  const ev = { network: 'concordium-testnet', label: 'TEAM worker-agent 1722 key rotation (card update, not a registration)', token: TOKEN, owner, payTo, cardUrl: CARD_URL, cardSha256: want, pqKeySha256: pqHash, attestationEd25519Pk: k.ed.pk, hostedEndpoint: API, txs, badgeFromChain: { state: local_.state, reason: local_.reason, pqKeyHash: local_.pqKeyHash }, badgeHosted: hosted, agentFinal: (await readAgent(TOKEN) as any).value };
  const evFile = resolve(REPO_ROOT, `evidence/worker-agent-rotation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(evFile, JSON.stringify(ev, bi, 1));
  console.log(JSON.stringify({ txs, badgeFromChain: local_.state, hostedIssues: hosted.body?.issues, hostedValid: hosted.body?.badge_valid, evidence: evFile }, bi, 1));
  process.exit(local_.state === 'valid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
