/**
 * Registers the TEAM reference worker-agent (apps/worker-agent) as a SECOND agent token in CIS-8004 <12802,0>.
 *   pnpm tsx scripts/register-worker-agent.ts            DRY-RUN ONLY (default): dry-runs register, builds the card, sends nothing
 *   pnpm tsx scripts/register-worker-agent.ts --send     register -> card -> ONE public gist -> setAgentURI -> badge checks (resumable)
 * Owner of the token: the gowe-derived role `workerAgentOwner`. Payment wallet (x402 payTo): role `workerAgentPay`.
 * The user approved exactly ONE extra registration ("Yes, register it"). This script refuses to register twice
 * (config/deployment.json `workerAgentToken`) and creates exactly one gist (evidence/worker-agent-gist.json).
 * GITHUB_TOKEN is read programmatically from the gowe env file and never printed.
 * Labelled TEAM: this agent is operated by the QHands team. It is not a third-party counterparty.
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigner, safeErr, CIS8004_SCHEMA_B64, REGISTRY, REGISTRY_CAIP, readAgent, readMetadataValue, tokenAddress, tokenIdBytes, accountSignerFrom, checkBadge, ensureAllowListed, readGoweEnv, EXPLORER_TX } from '@qhands/chain';
import { generateHybridKeys, pqKeyHash } from '@qhands/receipt';

export const PQ_KEY_METADATA = 'qhands.pq_key_sha256';
const send = process.argv.includes('--send');
const keyFile = resolve(REPO_ROOT, 'data/gowe/worker-agent-keys.private.json');
const cardFile = resolve(REPO_ROOT, 'data/gowe/worker-agent-card.json');
const gistFile = resolve(REPO_ROOT, 'evidence/worker-agent-gist.json');
const depFile = resolve(REPO_ROOT, 'config/deployment.json');
const toHex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const micro = (v: any) => String(v?.microCcdAmount ?? v ?? '0');
const bi = (_k: string, v: any) => typeof v === 'bigint' ? String(v) : v;

export const WORKER_SERVICE = { name: 'verify-document-hash', protocol: 'x402', scheme: 'exact', network: 'concordium-testnet', asset: 'EUDemo', priceMicro: '100000', description: 'Checks a document hash against a registered notarisation record and returns a signed attestation. Pays over x402 in EUDemo (test token).' };

/** The worker-agent card (registration-v1 shape plus the concordium-badge extension). Stable key order, LF only, one trailing newline. */
export function buildWorkerCard(o: { token: string; owner: string; payTo: string; pqKeyHash: string }): string {
  const net = REGISTRY_CAIP.split(':')[1];
  const card = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'QHands reference worker-agent (TEAM)',
    description: 'Reference worker-agent of the QHands project: sells one instant digital task (verify a document hash) behind an HTTP 402 endpoint. Before it accepts a payment it checks the payer agent\'s Concordium badge and hybrid post-quantum signature. Operated by the QHands team, not a third party. Concordium testnet only.',
    capabilities: { extensions: [{ uri: 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1', description: 'Verified by Concordium badge: on-chain agent identity in a CIS-8004 registry', required: false, params: { tokenAddress: `ccd:${net}/cis-2:${tokenAddress(o.token)}`, owner: { account: `ccd:${net}:${o.owner}` }, contracts: { cis8004: REGISTRY_CAIP }, verify: 'Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status=Active + card SHA-256 == metadata_hash.' } }] },
    pq: { scheme: 'ML-DSA-65', publicKeySha256: o.pqKeyHash, metadataKey: PQ_KEY_METADATA },
    payment: { scheme: 'exact', network: `ccd:${net}`, asset: 'EUDemo', payTo: o.payTo },
    services: [WORKER_SERVICE],
    supportedTrust: ['concordium-id-backed'],
  };
  return JSON.stringify(card, null, 2) + '\n';
}

async function sendUpdate(c: ReturnType<typeof getClient>, ownerAddr: string, method: sdk.ReceiveName.Type, param: any, usedEnergy: bigint) {
  const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex);
  const energy = sdk.Energy.create(BigInt(Math.ceil(Number(usedEnergy) * 1.5) + 500));
  const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(ownerAddr));
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: contract, receiveName: method, message: param }, energy)
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(ownerAddr), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
  const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner('workerAgentOwner')])) as any));
  await c.waitForTransactionFinalization(h, 180_000);
  const item: any = await c.getBlockItemStatus(h); const sum = item.outcome?.summary ?? {};
  if (sum.rejectReason || item.status !== 'finalized') throw new Error('rejected on chain: ' + JSON.stringify(sum.rejectReason ?? item.status, bi).slice(0, 200));
  return { txHash: h.toString(), cost: micro(sum.cost), sum };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('register-worker-agent.ts')) try {
  if (!existsSync(keyFile)) {
    const k = generateHybridKeys(); mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, JSON.stringify({ ed: { sk: toHex(k.ed25519.secretKey), pk: toHex(k.ed25519.publicKey) }, pq: { sk: toHex(k.mldsa65.secretKey), pk: toHex(k.mldsa65.publicKey) } }));
  }
  const keys = JSON.parse(readFileSync(keyFile, 'utf8'));
  const pqHash = pqKeyHash(Buffer.from(keys.pq.pk, 'hex'));
  const owner = await roleAddress('workerAgentOwner');
  const payTo = await roleAddress('workerAgentPay');
  const dep = JSON.parse(readFileSync(depFile, 'utf8'));
  const c = getClient();
  const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
  const schemaBuf = Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer;
  const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex);
  const ev: any = { network: 'concordium-testnet', registry: REGISTRY_CAIP, label: 'TEAM reference worker-agent', owner, payTo, pqKeyHash: pqHash, txs: [] as any[] };

  // 1. register
  let token: string | undefined = dep.workerAgentToken;
  if (!token) {
    const value = { agent_uri: { None: [] }, metadata_hash: { None: [] }, external_reference: { None: [] }, initial_metadata: [{ key: PQ_KEY_METADATA, value: [...Buffer.from(pqHash, 'utf8')] }] };
    const param = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('register'), value, schemaBuf, undefined as any);
    const method = sdk.ReceiveName.fromStringUnchecked('CIS-8004.register');
    const r: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter: param, energy: sdk.Energy.create(100000n) });
    console.log(JSON.stringify({ mode: send ? 'SEND (dry-run first)' : 'DRY-RUN ONLY (nothing sent)', step: 'register', owner, payTo, pqKeyHash: pqHash, dryRun: { tag: r.tag, usedEnergy: String(r.usedEnergy), reason: r.tag === 'failure' ? r.reason : undefined } }, bi, 1));
    if (r.tag !== 'success') { console.error('dry-run failed, refusing to send'); process.exit(1); }
    if (!send) {
      console.log('dry-run OK. Card preview (token id unknown until registration):');
      console.log(buildWorkerCard({ token: '0', owner, payTo, pqKeyHash: pqHash }).slice(0, 200) + '...');
      process.exit(0);
    }
    const { txHash, cost, sum } = await sendUpdate(c, owner, method, param, r.usedEnergy);
    const upd = [...(sum.events ?? [])].reverse().find((e: any) => e?.tag === 'Updated' && String(e.address?.index) === String(REGISTRY.index));
    const logs: string[] = (upd?.events ?? []).map((e: any) => String(e?.hex ?? e));
    const cands = new Set<string>();
    for (const l of logs) { const b = Buffer.from(l, 'hex'); for (let o = 0; o + 8 <= b.length; o++) { const v = b.readBigUInt64LE(o); if (v > 0n && v < 100_000_000n) cands.add(v.toString()); } }
    for (const t of [...cands].sort((a, b) => Number(b) - Number(a))) {
      const a = await readAgent(t);
      if (a.ok && a.value && a.value.ownerAccount === owner) { const m = await readMetadataValue(t, PQ_KEY_METADATA); if (m.ok && m.value === pqHash) { token = t; break; } }
    }
    if (!token) { console.error('token id not confirmed by readback; event logs:', logs); process.exit(1); }
    dep.workerAgentToken = token; dep.txs = [...(dep.txs ?? []), { label: 'register_worker_agent', hash: txHash, costMicroCcd: cost }];
    writeFileSync(depFile, JSON.stringify(dep, null, 2) + '\n');
    ev.txs.push({ label: 'register', hash: txHash, explorer: EXPLORER_TX(txHash), costMicroCcd: cost });
    console.log(JSON.stringify({ registered: true, token, txHash, costMicroCcd: cost }));
  }
  if (!send) { console.log('already registered: token', token); process.exit(0); }
  const rb = await readAgent(token);
  if (!rb.ok || !rb.value) throw new Error('readback of the new token failed');
  ev.readback = rb.value;
  if (rb.value.ownerAccount !== owner || rb.value.status !== 'Active') throw new Error('readback mismatch (owner or status)');

  // 2. card
  const card = buildWorkerCard({ token, owner, payTo, pqKeyHash: pqHash });
  if (!existsSync(cardFile)) writeFileSync(cardFile, card, { encoding: 'utf8' });
  const local = readFileSync(cardFile); const want = sha(local);
  if (want !== sha(card)) throw new Error('local card file differs from the freshly built card');

  // 3. exactly one gist
  if (!existsSync(gistFile)) {
    const gt = readGoweEnv('GITHUB_TOKEN'); if (!gt) throw new Error('GITHUB_TOKEN missing in the gowe env file');
    const r = await fetch('https://api.github.com/gists', { method: 'POST', headers: { authorization: `Bearer ${gt}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'qhands-setup', 'x-github-api-version': '2022-11-28' },
      body: JSON.stringify({ description: 'QHands reference worker-agent card (Concordium testnet, CIS-8004)', public: true, files: { 'qhands-worker-agent-card.json': { content: card } } }) });
    const j: any = await r.json(); if (r.status !== 201) throw new Error('gist create failed ' + r.status + ' ' + String(j?.message).slice(0, 120));
    const rev = j.history?.[0]?.version as string; const login = j.owner?.login;
    const rawUrl = `https://gist.githubusercontent.com/${login}/${j.id}/raw/${rev}/qhands-worker-agent-card.json`;
    const got = sha(Buffer.from(await (await fetch(rawUrl)).arrayBuffer()));
    const rec = { gistId: j.id, htmlUrl: j.html_url, owner: login, revision: rev, rawUrl, localSha256: want, fetchedSha256: got, match: got === want };
    writeFileSync(gistFile, JSON.stringify(rec, null, 1)); console.log(JSON.stringify(rec, null, 1));
  }
  const gist = JSON.parse(readFileSync(gistFile, 'utf8')); ev.gist = gist;
  if (!gist.match) throw new Error('gist bytes do not match the local card');

  // 4. setAgentURI (only if the chain does not already hold it)
  if (!(rb.value.agentUri === gist.rawUrl && rb.value.metadataHashHex === want)) {
    const res = await fetch(gist.rawUrl, { redirect: 'error' }); const body = Buffer.from(await res.arrayBuffer());
    if (res.status !== 200 || sha(body) !== want) throw new Error('fetched bytes do not hash to the local card sha256: refusing');
    const method = sdk.ReceiveName.fromStringUnchecked('CIS-8004.setAgentURI');
    const param: any = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('setAgentURI'),
      { token_id: tokenIdBytes(token).toString('hex'), agent_uri: { Some: [gist.rawUrl] }, metadata_hash: { Some: [[...Buffer.from(want, 'hex')]] } } as any, schemaBuf, undefined as any);
    const dry: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter: param, energy: sdk.Energy.create(100000n) });
    if (dry.tag !== 'success') throw new Error('setAgentURI dry-run failed: ' + JSON.stringify(dry.reason, bi).slice(0, 200));
    const { txHash, cost } = await sendUpdate(c, owner, method, param, dry.usedEnergy);
    dep.txs.push({ label: 'set_worker_agent_uri', hash: txHash, costMicroCcd: cost }); writeFileSync(depFile, JSON.stringify(dep, null, 2) + '\n');
    ev.txs.push({ label: 'setAgentURI', hash: txHash, explorer: EXPLORER_TX(txHash), costMicroCcd: cost });
  }

  // 5. EUDemo allow-list for the payment wallet (public testnet faucet; also credits test tokens)
  try { ev.payToAllowList = await ensureAllowListed(payTo); } catch (e) { ev.payToAllowList = { error: safeErr(e) }; }

  // 6. badge: our own derivation from finalized chain state, and the hosted checker (429/5xx = unknown, retried)
  let local_ = await checkBadge(token);
  for (let i = 0; i < 5 && local_.state === 'unknown'; i++) { await sleep(2000 * 2 ** i); local_ = await checkBadge(token); }
  let hosted: any = { state: 'unknown' };
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(`https://agent-registry-mcp.concordium.com/v1/check-badge/${tokenAddress(token)}?network=testnet`);
      const text = await r.text();
      if (r.status === 429 || r.status >= 500) { hosted = { state: 'unknown', httpStatus: r.status }; await sleep(3000 * 2 ** i); continue; }
      hosted = { httpStatus: r.status, body: (() => { try { return JSON.parse(text); } catch { return text.slice(0, 300); } })() }; break;
    } catch (e) { hosted = { state: 'unknown', error: safeErr(e) }; await sleep(3000 * 2 ** i); }
  }
  ev.tokenId = token; ev.cardSha256 = want; ev.badgeFinalizedState = { state: local_.state, reason: local_.reason, checks: local_.checks }; ev.badgeHosted = hosted;
  ev.agentFinal = (await readAgent(token)).ok ? (await readAgent(token) as any).value : null;
  const evFile = resolve(REPO_ROOT, `evidence/register-worker-agent-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(evFile, JSON.stringify(ev, bi, 1));
  console.log(JSON.stringify({ token, badgeFromChain: local_.state, badgeHosted: hosted, evidence: evFile }, bi, 1));
  process.exit(local_.state === 'valid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
