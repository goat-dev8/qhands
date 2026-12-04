/**
 * R33: gives the QHands agent (registry token) a PAYMENT WALLET that is separate from its owner account.
 * CIS-8004 setAgentWallet(token, newWallet, deadline, signature) is sent by the owner; the NEW wallet must sign a 162-byte canonical message
 * (prefix, token, owner, new wallet, wallet nonce, deadline, registry address, genesis hash) with its own Ed25519 key.
 *   pnpm tsx scripts/set-agent-wallet.ts            dry-run (default): builds, signs and asks the node, sends nothing
 *   pnpm tsx scripts/set-agent-wallet.ts --send     sends, reads the wallet back, re-checks the badge
 * Concordium's registry MCP is used as a convenience (the canonical bytes and the wire form); every byte is rebuilt locally and compared,
 * and the node's dry-run is the authority.
 */
import * as sdk from '@concordium/web-sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigner, roleSigningKeyHex, signDigestHex, safeErr, REGISTRY, readAgent, tokenAddress, accountSignerFrom, checkBadge, accountExists, EXPLORER_TX } from '@qhands/chain';

const send = process.argv.includes('--send');
// default: QHands agent 1716 (owner + agentPay roles). SET_WALLET_TOKEN=1722 SET_WALLET_OWNER_ROLE=workerAgentOwner SET_WALLET_PAY_ROLE=workerAgentPay does the same for the team worker-agent.
const OWNER_ROLE = (process.env.SET_WALLET_OWNER_ROLE ?? 'owner') as 'owner', PAY_ROLE = (process.env.SET_WALLET_PAY_ROLE ?? 'agentPay') as 'agentPay';
const MCP = 'https://agent-registry-mcp.concordium.com/mcp';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function mcp(tool: string, args: Record<string, unknown>): Promise<any> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(MCP, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { ...args, network: 'testnet' } } }) });
    if (r.status === 429 || r.status >= 500) { await sleep(3000 * (i + 1)); continue; }
    const j: any = await r.json(); if (j.result?.isError) throw new Error(`registry MCP ${tool}: ${String(j.result.content?.[0]?.text).slice(0, 200)}`);
    return JSON.parse(j.result.content[0].text);
  }
  throw new Error('registry MCP unavailable (429/5xx): convenience service only, retry later');
}
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };

try {
  const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
  const token: string = process.env.SET_WALLET_TOKEN ?? dep.agentToken; if (!token) throw new Error('no agentToken in config/deployment.json');
  const owner = await roleAddress(OWNER_ROLE), wallet = await roleAddress(PAY_ROLE);
  if (!(await accountExists(wallet))) throw new Error('the agentPay account does not exist yet: run scripts/setup-accounts.ts');
  const before = await readAgent(token); if (!before.ok || !before.value) throw new Error('cannot read the agent from the registry');
  if (before.value.ownerAccount !== owner) throw new Error('the registry owner of the token is not the configured owner role');
  console.log(JSON.stringify({ mode: send ? 'SEND (dry-run first)' : 'DRY-RUN ONLY', token, owner, newWallet: wallet, walletBefore: before.value.agentWallet }));

  const deadlineMs = BigInt(Date.now() + 30 * 60_000);
  const conv = await mcp('set_agent_wallet_canonical_bytes', { token_id: token, new_wallet: wallet, deadline_unix_ms: Number(deadlineMs) });
  const c = getClient();
  const genesis = (await c.getConsensusStatus()).genesisBlock.toString();
  const local = Buffer.concat([
    Buffer.from('CIS-8004/v1/setAgentWallet'), u64(BigInt(token)), Buffer.from(sdk.AccountAddress.fromBase58(owner).decodedAddress), Buffer.from(sdk.AccountAddress.fromBase58(wallet).decodedAddress),
    u64(BigInt(conv.wallet_set_nonce)), u64(deadlineMs), u64(REGISTRY.index), u64(REGISTRY.subindex), Buffer.from(genesis, 'hex'),
  ]);
  if (local.length !== 162 || local.toString('hex') !== conv.bytes_hex) throw new Error('canonical message rebuilt locally differs from the registry MCP: refusing to sign');
  const sig = await signDigestHex(local.toString('hex'), roleSigningKeyHex(PAY_ROLE));
  const sigMap = Buffer.concat([Buffer.from([1, 0, 1, 0, 0]), Buffer.from(sig, 'hex')]); // AccountSignatures { 0: { 0: Ed25519 } }
  const lenPrefix = Buffer.alloc(4); lenPrefix.writeUInt32LE(sigMap.length);
  const param = Buffer.concat([Buffer.from([8]), u64(BigInt(token)), Buffer.from(sdk.AccountAddress.fromBase58(wallet).decodedAddress), u64(deadlineMs), lenPrefix, sigMap]);
  const built = await mcp('build_set_agent_wallet', { token_id: token, new_wallet: wallet, deadline_unix_ms: Number(deadlineMs), signature_hex: sig, sender: owner });
  if (built.parameter_hex !== param.toString('hex')) throw new Error('parameter built locally differs from the registry MCP: refusing to send');

  const contract = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex), method = sdk.ReceiveName.fromStringUnchecked('CIS-8004.setAgentWallet');
  const parameter = sdk.Parameter.fromBuffer(param as any);
  const dry: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract, method, parameter, energy: sdk.Energy.create(100000n) });
  console.log(JSON.stringify({ dryRun: { tag: dry.tag, usedEnergy: String(dry.usedEnergy), reason: dry.tag === 'failure' ? dry.reason : undefined } }, (_k, v) => typeof v === 'bigint' ? String(v) : v));
  if (dry.tag !== 'success') throw new Error('dry-run failed, refusing to send');
  if (!send) process.exit(0);

  const energy = sdk.Energy.create(BigInt(Math.ceil(Number(dry.usedEnergy) * 1.5) + 500));
  const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(owner));
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: contract, receiveName: method, message: parameter }, energy)
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(owner), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
  const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner(OWNER_ROLE)])) as any));
  await c.waitForTransactionFinalization(h, 180_000);
  const sum: any = ((await c.getBlockItemStatus(h)) as any).outcome?.summary ?? {};
  if (sum.rejectReason) throw new Error('setAgentWallet rejected on chain: ' + JSON.stringify(sum.rejectReason, (_k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 200));
  const txHash = h.toString();

  // read back from the chain (authority), then the same through the registry MCP (convenience)
  const after = await readAgent(token);
  const av = after.ok ? after.value : null; const walletOk = !!av && av.agentWallet === wallet && av.ownerAccount === owner;
  let mcpWallet: string | null = null; try { mcpWallet = (await mcp('get_agent_wallet', { token_id: token })).agent_wallet ?? null; } catch { /* convenience only */ }
  const badge = await (async () => { for (let i = 0; i < 5; i++) { const b = await checkBadge(token); if (b.state !== 'unknown') return b; await sleep(2000 * 2 ** i); } return checkBadge(token); })();
  let hosted: unknown = null; try { hosted = await mcp('check_badge', { id: tokenAddress(token) }); } catch (e) { hosted = { unknown: safeErr(e) }; }
  const file = resolve(REPO_ROOT, `evidence/set-agent-wallet-${token}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ network: 'concordium-testnet', token, txHash, explorer: EXPLORER_TX(txHash), owner, paymentWallet: wallet, walletBefore: before.value.agentWallet, walletAfterChain: av?.agentWallet ?? null, walletAfterRegistryMcp: mcpWallet, walletOk,
    badgeAuthority: { state: badge.state, reason: badge.reason }, badgeConvenience: hosted }, null, 1));
  console.log(JSON.stringify({ txHash, walletOk, walletAfter: av?.agentWallet, badge: badge.state, badgeReason: badge.reason, evidence: file }, null, 1));
  process.exit(walletOk && badge.state === 'valid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
