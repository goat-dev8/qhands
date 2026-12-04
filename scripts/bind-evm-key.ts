/**
 * CIS-8 external key binding for the QHands agent (token 1716), on Concordium testnet.
 *   npx tsx scripts/bind-evm-key.ts          DRY-RUN: generates the EVM key if missing (data/gowe/agent-evm.private.json, git-ignored),
 *                                            builds the CIS-8 proof, dry-runs registerExternalKey and setExternalReference, sends nothing
 *   npx tsx scripts/bind-evm-key.ts --send   sends registerExternalKey (owner role) then CIS-8004.setExternalReference, reads both back
 * The proof of control is a secp256k1 `ethereum-personal-sign` signature over the CIS-8 canonical message, verified on chain by CIS-8.
 */
import * as sdk from '@concordium/web-sdk';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, getClient, roleAddress, roleSigner, accountSignerFrom, safeErr, EXPLORER_TX, REGISTRY, readAgent, newEvmKey, genesisHashHex, cis8CanonicalMessage, evmPersonalSign, registerExternalKeyParam, setExternalReferenceParam, readExternalKey, CIS8, EVM_NAMESPACE } from '@qhands/chain';
import { writeEvidence, liveTx, type LiveTx } from './lib/a2a-evidence.js';

const send = process.argv.includes('--send');
const keyFile = resolve(REPO_ROOT, 'data/gowe/agent-evm.private.json');
const bi = (_k: string, v: any) => typeof v === 'bigint' ? String(v) : v;
try {
  const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
  const token: string = dep.agentToken;
  if (!existsSync(keyFile)) writeFileSync(keyFile, JSON.stringify(newEvmKey()));
  const key = JSON.parse(readFileSync(keyFile, 'utf8'));
  const owner = await roleAddress('owner');
  const c = getClient();
  const genesis = await genesisHashHex();
  const msg = cis8CanonicalMessage({ account: owner, genesisHashHex: genesis, publicKeyCompressedHex: key.publicKeyCompressedHex });
  const regMethod = sdk.ReceiveName.fromStringUnchecked('CIS-8.registerExternalKey');
  const regAddr = sdk.ContractAddress.create(CIS8.index, CIS8.subindex);
  const dry = async (addr: sdk.ContractAddress.Type, method: sdk.ReceiveName.Type, param: Buffer) => { const r: any = await c.invokeContract({ invoker: sdk.AccountAddress.fromBase58(owner), contract: addr, method, parameter: sdk.Parameter.fromBuffer(param as any), energy: sdk.Energy.create(200000n) }); return r; };
  // the spec says "r || s || v" without fixing v; try 27/28 first, then 0/1
  let param!: Buffer, dr: any; const tried: string[] = [];
  for (const off of [27, 0]) {
    param = registerExternalKeyParam({ publicKeyCompressedHex: key.publicKeyCompressedHex, signature: evmPersonalSign(msg, key.secretKeyHex, off) });
    dr = await dry(regAddr, regMethod, param); tried.push(`v+${off}: ${dr.tag}${dr.tag === 'failure' ? ' ' + JSON.stringify(dr.reason, bi).slice(0, 80) : ''}`);
    if (dr.tag === 'success') break;
  }
  console.log(JSON.stringify({ mode: send ? 'SEND' : 'DRY-RUN', token, owner, evmAddress: key.address, publicKey: key.publicKeyCompressedHex, namespace: EVM_NAMESPACE, genesis, registerDryRun: tried, usedEnergy: String(dr.usedEnergy) }, bi, 1));
  const already = await readExternalKey(key.publicKeyCompressedHex);
  if (dr.tag !== 'success' && !(already.ok && already.value)) { console.error('registerExternalKey dry-run failed'); process.exit(1); }
  const extParam = setExternalReferenceParam(token, key.publicKeyCompressedHex);
  const extMethod = sdk.ReceiveName.fromStringUnchecked('CIS-8004.setExternalReference');
  const extAddr = sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex);
  if (!send) { console.log('setExternalReference dry-run is only meaningful after the key is registered (the registry reads CIS-8 ownerOfKey). Nothing sent.'); process.exit(0); }

  const txs: LiveTx[] = [];
  const sendUpdate = async (label: string, addr: sdk.ContractAddress.Type, method: sdk.ReceiveName.Type, p: Buffer, used: bigint) => {
    const nonce = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(owner));
    const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: addr, receiveName: method, message: sdk.Parameter.fromBuffer(p as any) }, sdk.Energy.create(BigInt(Math.ceil(Number(used) * 1.5) + 1000)))
      .addMetadata({ sender: sdk.AccountAddress.fromBase58(owner), nonce: nonce.nonce, expiry: sdk.TransactionExpiry.futureMinutes(10) }).build();
    const h = await c.sendTransaction(sdk.Transaction.finalize(await sdk.Transaction.sign(tx as any, accountSignerFrom([roleSigner('owner')])) as any));
    await c.waitForTransactionFinalization(h, 180_000);
    const item: any = await c.getBlockItemStatus(h); const sum = item.outcome?.summary ?? {};
    const rej = sum.rejectReason ? JSON.stringify(sum.rejectReason, bi).slice(0, 200) : null;
    txs.push(liveTx(label, h.toString(), !rej, { reject: rej, costMicroCcd: String(sum.cost?.microCcdAmount ?? sum.cost ?? '0') }));
    console.log(label, rej ? 'REJECTED ' + rej : 'OK', EXPLORER_TX(h.toString()));
    if (rej) throw new Error(label + ' rejected on chain');
  };
  if (!(already.ok && already.value)) await sendUpdate('CIS-8 registerExternalKey (EVM key -> owner account)', regAddr, regMethod, param, dr.usedEnergy);
  const rb = await readExternalKey(key.publicKeyCompressedHex);
  if (!rb.ok || !rb.value || rb.value.owner !== owner || rb.value.status !== 'Active') throw new Error('CIS-8 readback does not show an active binding to the owner account');
  const d2 = await dry(extAddr, extMethod, extParam);
  if (d2.tag !== 'success') throw new Error('setExternalReference dry-run failed: ' + JSON.stringify(d2.reason, bi).slice(0, 200));
  await sendUpdate('CIS-8004 setExternalReference (token ' + token + ' -> EVM key)', extAddr, extMethod, extParam, d2.usedEnergy);
  const byRef: any = await dry(extAddr, sdk.ReceiveName.fromStringUnchecked('CIS-8004.agentByExternalReference'), extParam.subarray(10));
  const retBytes = byRef.tag === 'success' ? Buffer.from(byRef.returnValue.buffer) : Buffer.alloc(0);
  const resolvedToken = retBytes.length >= 10 && retBytes[0] === 1 && retBytes[1] === 8 ? retBytes.readBigUInt64LE(2).toString() : null;
  const agent = await readAgent(token);
  const f = writeEvidence('cis8-binding', { agentToken: token, owner, evmAddress: key.address, evmPublicKeyCompressed: key.publicKeyCompressedHex, namespace: EVM_NAMESPACE, cis8: `<${CIS8.index},${CIS8.subindex}>`, txs, cis8Readback: rb.value, agentByExternalReferenceResolvesToToken: resolvedToken, agentStillActive: agent.ok && agent.value?.status === 'Active' });
  console.log(JSON.stringify({ cis8Readback: rb.value, resolvedToken, evidence: f }, bi, 1));
} catch (e) { console.error(safeErr(e)); process.exit(1); }
