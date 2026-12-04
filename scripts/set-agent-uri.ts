/**
 * Points the registered QHands agent at its public agent card: CIS-8004 setAgentURI(token, uri, sha256(card)) from gowe's `owner` role.
 *   pnpm tsx scripts/set-agent-uri.ts --url <raw gist URL pinned to a revision sha>            dry-run (default)
 *   pnpm tsx scripts/set-agent-uri.ts --url <raw gist URL pinned to a revision sha> --send     send, read back, check the badge
 * Refuses to continue unless the bytes fetched from the URL hash to exactly the sha256 of the local card (data/gowe/agent-card.json).
 * A 429 or 5xx from the badge checker is "unknown", never "invalid": it is retried with backoff.
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigner, safeErr, CIS8004_SCHEMA_B64, REGISTRY, readAgent, tokenIdBytes, tokenAddress, accountSignerFrom, checkBadge, EXPLORER_TX } from '@qhands/chain';

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const send = process.argv.includes('--send');
const url = arg('--url');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

try {
  if (!url) throw new Error('--url is required (raw gist URL that includes the revision sha)');
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('url must be https');
  if (!/\b[0-9a-f]{40}\b/.test(u.pathname)) throw new Error('url must be pinned to a revision sha (40 hex chars in the path), so the bytes can never change under the on-chain hash');
  const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
  const token: string = dep.agentToken; if (!token) throw new Error('config/deployment.json has no agentToken: register first');
  const local = readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-card.json'));
  const want = sha(local);
  const res = await fetch(url, { redirect: 'error' });
  const body = Buffer.from(await res.arrayBuffer());
  const got = sha(body);
  console.log(JSON.stringify({ url, status: res.status, localCardSha256: want, fetchedSha256: got, bytesLocal: local.length, bytesFetched: body.length }, null, 1));
  if (res.status !== 200 || got !== want) throw new Error('fetched bytes do not hash to the local card sha256: refusing (this is the card-hash-mismatch failure that makes a badge invalid)');

  const owner = await roleAddress('owner');
  const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
  const schema = Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer;
  const param: any = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('setAgentURI'),
    { token_id: tokenIdBytes(token).toString('hex'), agent_uri: { Some: [url] }, metadata_hash: { Some: [[...Buffer.from(want, 'hex')]] } } as any, schema, undefined as any);
  const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex); const method = sdk.ReceiveName.fromStringUnchecked('CIS-8004.setAgentURI');
  const c = getClient();
  const dry: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter: param, energy: sdk.Energy.create(100000n) });
  console.log(JSON.stringify({ mode: send ? 'SEND (dry-run first)' : 'DRY-RUN ONLY', token, owner, dryRun: { tag: dry.tag, usedEnergy: String(dry.usedEnergy), reason: dry.tag === 'failure' ? dry.reason : undefined } }, (_k, v) => typeof v === 'bigint' ? String(v) : v, 1));
  if (dry.tag !== 'success') { console.error('dry-run failed, refusing to send'); process.exit(1); }
  if (!send) process.exit(0);

  const energy = sdk.Energy.create(BigInt(Math.ceil(Number(dry.usedEnergy) * 1.5) + 500));
  const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(owner));
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: contract, receiveName: method, message: param }, energy)
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(owner), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
  const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner('owner')])) as any));
  await c.waitForTransactionFinalization(h, 180_000);
  const item: any = await c.getBlockItemStatus(h); const sum = item.outcome?.summary ?? {};
  if (sum.rejectReason) throw new Error('setAgentURI rejected on chain: ' + JSON.stringify(sum.rejectReason, (_k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 200));
  const txHash = h.toString();
  const rb = await readAgent(token);
  const readback = rb.ok && rb.value ? rb.value : null;
  const uriOk = !!readback && readback.agentUri === url && readback.metadataHashHex === want;

  // badge: our own derivation and the hosted checker (429 and 5xx are UNKNOWN, retried with backoff)
  const local_ = await (async () => { for (let i = 0; i < 5; i++) { const b = await checkBadge(token); if (b.state !== 'unknown') return b; await sleep(2000 * 2 ** i); } return await checkBadge(token); })();
  let hosted: any = { state: 'unknown' };
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(`https://agent-registry-mcp.concordium.com/v1/check-badge/${tokenAddress(token)}?network=testnet`);
      const text = await r.text();
      if (r.status === 429 || r.status >= 500) { hosted = { state: 'unknown', httpStatus: r.status }; await sleep(3000 * 2 ** i); continue; }
      hosted = { httpStatus: r.status, body: (() => { try { return JSON.parse(text); } catch { return text.slice(0, 300); } })() }; break;
    } catch (e) { hosted = { state: 'unknown', error: safeErr(e) }; await sleep(3000 * 2 ** i); }
  }
  const evFile = resolve(REPO_ROOT, `evidence/set-agent-uri-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(evFile, JSON.stringify({ network: 'concordium-testnet', token, txHash, explorer: EXPLORER_TX(txHash), url, cardSha256: want, readback, uriOk, badgeLocal: { state: local_.state, reason: local_.reason, checks: local_.checks }, badgeHosted: hosted }, null, 1));
  console.log(JSON.stringify({ txHash, uriOk, badgeLocal: local_.state, badgeLocalReason: local_.reason, badgeHosted: hosted, evidence: evFile }, null, 1));
  process.exit(uriOk && local_.state === 'valid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
