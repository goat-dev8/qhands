/**
 * Points a registered token at its card served from our domain: CIS-8004 setAgentURI(token, uri, sha256(card)) from the token's owner role.
 *   tsx scripts/set-card-uri.ts --token 1722 --owner-role workerAgentOwner --path agents/1722/agent-card-v2.json [--send]
 * Refuses unless the bytes SERVED at the URL hash to exactly the local file (so the on-chain hash always matches what the badge check fetches).
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleSigner, roleAddress, safeErr, CIS8004_SCHEMA_B64, REGISTRY, readAgent, tokenIdBytes, accountSignerFrom, checkBadge, tokenAddress, EXPLORER_TX } from '@qhands/chain';
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const send = process.argv.includes('--send'), TOKEN = arg('--token')!, ROLE = arg('--owner-role') as 'owner', PATH = arg('--path')!;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const bi = (_k: string, v: any) => typeof v === 'bigint' ? String(v) : v;
try {
  if (!TOKEN || !ROLE || !PATH) throw new Error('--token, --owner-role and --path are required');
  const URL_ = `https://qhands.vercel.app/${PATH}`;
  const local = readFileSync(resolve(REPO_ROOT, 'apps/web/public', PATH)), want = sha(local);
  const served = Buffer.from(await (await fetch(URL_, { cache: 'no-store' })).arrayBuffer());
  if (sha(served) !== want) throw new Error(`the served bytes (${sha(served)}) differ from the local card (${want}): deploy the card first`);
  const owner = await roleAddress(ROLE), c = getClient();
  const cur = await readAgent(TOKEN); if (!cur.ok || !cur.value) throw new Error('cannot read the agent'); if (cur.value.ownerAccount !== owner) throw new Error('owner role is not the registry owner');
  const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex), method = sdk.ReceiveName.fromStringUnchecked('CIS-8004.setAgentURI');
  const value = { token_id: tokenIdBytes(TOKEN).toString('hex'), agent_uri: { Some: [URL_] }, metadata_hash: { Some: [[...Buffer.from(want, 'hex')]] } };
  const param: any = sdk.serializeUpdateContractParameters(sdk.ContractName.fromStringUnchecked('CIS-8004'), sdk.EntrypointName.fromStringUnchecked('setAgentURI'), value, Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer, undefined as any);
  const dry: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter: param, energy: sdk.Energy.create(100000n) });
  console.log(JSON.stringify({ token: TOKEN, want, hashOnChainNow: cur.value.metadataHashHex, dry: dry.tag, mode: send ? 'SEND' : 'DRY' }));
  if (dry.tag !== 'success') throw new Error('dry-run failed: ' + JSON.stringify(dry.reason, bi).slice(0, 200));
  if (!send) process.exit(0);
  const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(owner));
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: contract, receiveName: method, message: param }, sdk.Energy.create(BigInt(Math.ceil(Number(dry.usedEnergy) * 1.5) + 500)))
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(owner), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
  const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner(ROLE)])) as any));
  await c.waitForTransactionFinalization(h, 180_000);
  const item: any = await c.getBlockItemStatus(h); if (item.outcome?.summary?.rejectReason) throw new Error('rejected: ' + JSON.stringify(item.outcome.summary.rejectReason, bi).slice(0, 200));
  let hosted: any = null;
  for (let i = 0; i < 6; i++) { const r = await fetch(`https://agent-registry-mcp.concordium.com/v1/check-badge/${tokenAddress(TOKEN)}?network=testnet`); if (r.status === 429 || r.status >= 500) { await sleep(3000 * 2 ** i); continue; } hosted = await r.json(); break; }
  const local_ = await checkBadge(TOKEN);
  console.log(JSON.stringify({ tx: h.toString(), explorer: EXPLORER_TX(h.toString()), cardSha256: want, badgeFromChain: local_.state, hostedBadgeValid: hosted?.badge_valid, hostedIssues: hosted?.issues }, bi));
  process.exit(hosted?.badge_valid === true && (hosted.issues ?? []).length === 0 ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
