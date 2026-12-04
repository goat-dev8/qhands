/**
 * Deploys the qhands_policy module and initialises the contract from gowe-derived accounts (testnet only).
 * owner = deployer (role `owner`), admin = role policyAdmin, verifier = role policyVerifier, registry = <12802,0>.
 * Writes public facts only to config/deployment.json. Idempotent: a recorded contract is not re-created.
 */
import { createHash } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigningKeyHex, safeErr } from '@qhands/chain';

const FILE = resolve(REPO_ROOT, 'config/deployment.json');
const WASM = resolve(REPO_ROOT, 'contracts/qhands_policy/deployed/qhands_policy.wasm.v1');
const dep: any = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { network: 'testnet', txs: [] };
const save = () => writeFileSync(FILE, JSON.stringify(dep, null, 2) + '\n');
const client = getClient();
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const acct = (a: string) => Buffer.from(sdk.AccountAddress.fromBase58(a).decodedAddress);

async function send(role: 'owner', label: string, build: (m: any) => any) {
  const address = await roleAddress(role);
  const signer = sdk.buildAccountSigner(roleSigningKeyHex(role));
  const sender = sdk.AccountAddress.fromBase58(address);
  const nonce = (await client.getNextAccountNonce(sender)).nonce;
  const tx = build({ sender, nonce, expiry: sdk.TransactionExpiry.futureMinutes(20) });
  const h = await client.sendTransaction(await sdk.Transaction.signAndFinalize(tx.build(), signer));
  await client.waitForTransactionFinalization(h, 180000);
  const st: any = await client.getBlockItemStatus(h);
  const s = st.outcome?.summary ?? {};
  const failed = s.transactionType === 'failed' || s.rejectReason !== undefined;
  if (failed) throw new Error(`${label} rejected: ${JSON.stringify(s.rejectReason).slice(0, 200)}`);
  dep.txs.push({ label, hash: h.toString(), costMicroCcd: String(s.cost?.microCcdAmount ?? s.cost ?? 0) });
  save();
  console.log(label, h.toString());
  return s;
}
try {
  const full = readFileSync(WASM);
  const raw = full.subarray(8); // strip version(4) + length(4) prefix
  const moduleRef = createHash('sha256').update(full).digest('hex');
  if (!dep.module) {
    const s = await send('owner', 'deploy_module', m => sdk.Transaction.deployModule({ source: new Uint8Array(raw), version: 1 }).addMetadata(m));
    dep.module = { ref: moduleRef, sizeBytes: full.length };
    save();
  }
  if (!dep.contract) {
    const admin = await roleAddress('policyAdmin'), verifier = await roleAddress('policyVerifier');
    const param = Buffer.concat([u64(12802n), u64(0n), acct(admin), acct(verifier)]);
    const s = await send('owner', 'init_qhands_policy', m => sdk.Transaction.initContract({
      amount: sdk.CcdAmount.zero(), moduleRef: sdk.ModuleReference.fromHexString(dep.module.ref), initName: sdk.ContractName.fromString('qhands_policy'), param: sdk.Parameter.fromBuffer(param as any),
    }, sdk.Energy.create(30000n)).addMetadata(m));
    const addr = s.contractInitialized?.address ?? s.address;
    if (!addr) throw new Error('no contract address in summary');
    dep.contract = { index: String(addr.index), subindex: String(addr.subindex) };
    dep.roles = { owner: await roleAddress('owner'), admin, verifier, registry: '<12802,0>' };
    save();
  }
  console.log('qhands_policy', `<${dep.contract.index},${dep.contract.subindex}>`, 'module', dep.module.ref);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
