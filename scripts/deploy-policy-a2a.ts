/**
 * Deploys the A2A build of qhands_policy (adds `accept_as_agent`) as a NEW instance from gowe's `owner` role (testnet only).
 * The previous instance (config/deployment.json `contract`, <13225,0>) is left untouched and documented as `previous`.
 * Result is recorded under the new key `a2a` in config/deployment.json. Idempotent: a recorded instance is not re-created.
 */
import { createHash } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigningKeyHex, safeErr, EXPLORER_TX } from '@qhands/chain';

const FILE = resolve(REPO_ROOT, 'config/deployment.json');
const WASM = resolve(REPO_ROOT, 'contracts/qhands_policy/deployed/qhands_policy_a2a.wasm.v1');
const dep: any = JSON.parse(readFileSync(FILE, 'utf8'));
const save = () => writeFileSync(FILE, JSON.stringify(dep, null, 2) + '\n');
const client = getClient();
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const acct = (a: string) => Buffer.from(sdk.AccountAddress.fromBase58(a).decodedAddress);

async function send(label: string, build: (m: any) => any) {
  const sender = sdk.AccountAddress.fromBase58(await roleAddress('owner'));
  const nonce = (await client.getNextAccountNonce(sender)).nonce;
  const tx = build({ sender, nonce, expiry: sdk.TransactionExpiry.futureMinutes(20) });
  const h = await client.sendTransaction(await sdk.Transaction.signAndFinalize(tx.build(), sdk.buildAccountSigner(roleSigningKeyHex('owner'))));
  await client.waitForTransactionFinalization(h, 180000);
  const st: any = await client.getBlockItemStatus(h);
  const s = st.outcome?.summary ?? {};
  if (s.transactionType === 'failed' || s.rejectReason !== undefined) throw new Error(`${label} rejected: ${JSON.stringify(s.rejectReason, (_k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 200)}`);
  const cost = String(s.cost?.microCcdAmount ?? s.cost ?? 0);
  console.log(label, h.toString(), EXPLORER_TX(h.toString()), cost);
  return { s, hash: h.toString(), cost };
}
try {
  if (!dep.a2a) {
    dep.a2a = { previousInstance: { index: dep.contract.index, subindex: dep.contract.subindex, note: 'M1/M2 instance without accept_as_agent; kept as is' }, txs: [] };
    save();
  }
  const a = dep.a2a;
  const full = readFileSync(WASM);
  const raw = full.subarray(8);
  if (!a.module) {
    const r = await send('deploy_module_a2a', m => sdk.Transaction.deployModule({ source: new Uint8Array(raw), version: 1 }).addMetadata(m));
    a.module = { ref: createHash('sha256').update(full).digest('hex'), sizeBytes: full.length }; a.txs.push({ label: 'deploy_module_a2a', hash: r.hash, costMicroCcd: r.cost }); save();
  }
  if (!a.contract) {
    const admin = await roleAddress('policyAdmin'), verifier = await roleAddress('policyVerifier');
    const param = Buffer.concat([u64(12802n), u64(0n), acct(admin), acct(verifier)]);
    const r = await send('init_qhands_policy_a2a', m => sdk.Transaction.initContract({ amount: sdk.CcdAmount.zero(), moduleRef: sdk.ModuleReference.fromHexString(a.module.ref), initName: sdk.ContractName.fromString('qhands_policy'), param: sdk.Parameter.fromBuffer(param as any) }, sdk.Energy.create(30000n)).addMetadata(m));
    const addr = r.s.contractInitialized?.address ?? r.s.address; if (!addr) throw new Error('no contract address in summary');
    a.contract = { index: String(addr.index), subindex: String(addr.subindex) }; a.roles = { admin, verifier, registry: '<12802,0>' };
    a.txs.push({ label: 'init_qhands_policy_a2a', hash: r.hash, costMicroCcd: r.cost }); save();
  }
  console.log('qhands_policy a2a', `<${a.contract.index},${a.contract.subindex}>`, 'module', a.module.ref);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
