/**
 * "Sign only what you have verified", in the browser. Field checks always run. The deep check recomputes the digest from the parameters
 * with the Concordium SDK (loaded on demand) so the service cannot get a signature over a different transaction than the one shown.
 */
export interface Pending { actionId: string; kind: string; digest: string; params: any; rolesNeeded: string[]; signed: string[] }
/** policy: the task's contract call target (from the task view); proofSha256: the hash of the photo sealed in this browser (submit_proof only) */
export interface Ctx { myPub: string; myPubB?: string | null; /** custody version of the task (1, 2 or 3) */ custody?: number; taskId?: string; agentAccount?: string; escrow: string | null; wageMicro: string; workerAccount: string; policy?: { contract?: string | null; taskId?: string | number | null } | null; proofSha256?: string | null }
export interface Verdict { ok: boolean; reason?: string; deep: 'recomputed' | 'fields-only'; note?: string }

const bigintReviver = (_k: string, v: any) => (v && typeof v === 'object' && '$bigint' in v ? BigInt(v.$bigint) : v);

export function fieldCheck(p: Pending, c: Ctx): { ok: boolean; reason?: string } {
  if (p.kind === 'escrow_deploy') {
    const k = p.params?.publicKeys;
    if (c.custody === 3) { // custody v3: no hirer key; my two keys at indexes 0 and 1, the two verifiers at 2 and 3, all four must sign
      if (!k || k.agent !== undefined) return { ok: false, reason: 'this is a custody v3 task: the escrow must not contain a hirer key' };
      if (k.worker !== c.myPub) return { ok: false, reason: 'the escrow does not contain your worker key at index 0' };
      if (!c.myPubB || k.workerB !== c.myPubB) return { ok: false, reason: 'the escrow does not contain your second key at index 1' };
      if (p.params.digestHex !== p.digest) return { ok: false, reason: 'the digest differs from the escrow parameters' };
      if (c.escrow && p.params.address !== c.escrow) return { ok: false, reason: 'the escrow address differs from the one announced at accept' };
      if (new Set([k.worker, k.workerB, k.verifierA, k.verifierB]).size !== 4) return { ok: false, reason: 'the escrow keys are not 4 distinct keys' };
      return { ok: true };
    }
    if (!k || k.worker !== c.myPub) return { ok: false, reason: 'the escrow does not contain your worker key at index 1' };
    if (p.params.digestHex !== p.digest) return { ok: false, reason: 'the digest differs from the escrow parameters' };
    if (c.escrow && p.params.address !== c.escrow) return { ok: false, reason: 'the escrow address differs from the one announced at accept' };
    if (k.workerB !== undefined || c.myPubB) { // custody v2: 5 keys, my second key at index 4
      if (!c.myPubB || k.workerB !== c.myPubB) return { ok: false, reason: 'the escrow does not contain your second key at index 4' };
      const keys5 = [k.agent, k.worker, k.verifierA, k.verifierB, k.workerB]; if (new Set(keys5).size !== 5) return { ok: false, reason: 'the escrow keys are not 5 distinct keys' };
      return { ok: true };
    }
    const keys = [k.agent, k.worker, k.verifierA, k.verifierB]; if (new Set(keys).size !== 4) return { ok: false, reason: 'the escrow keys are not 4 distinct keys' };
    return { ok: true };
  }
  if (p.kind === 'release') {
    const t = p.params;
    if (t.sender !== c.escrow) return { ok: false, reason: `the release is not from your escrow (${String(t.sender).slice(0, 8)}…)` };
    if (t.recipient !== c.workerAccount) return { ok: false, reason: 'the release does not pay your account' };
    if (String(t.micro) !== c.wageMicro) return { ok: false, reason: `the release amount is ${t.micro}, the wage is ${c.wageMicro}` };
    const n = c.myPubB ? 4 : 3;
    if (t.numSignatures !== n) return { ok: false, reason: `the release does not use the ${n}-signature set` };
    if (t.expirySec < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'the release request has expired' };
    return { ok: true };
  }
  if (p.kind === 'refund_presign') {
    // custody v2: the only refund the escrow can make without me: the whole wage, back to the hirer, escrow nonce 1, fixed memo
    const t = p.params;
    if (!c.escrow || t.sender !== c.escrow) return { ok: false, reason: 'the pre-signed refund is not from your escrow' };
    if (!c.agentAccount || t.recipient !== c.agentAccount) return { ok: false, reason: 'the pre-signed refund does not go back to the hirer\'s account' };
    if (String(t.micro) !== c.wageMicro) return { ok: false, reason: `the refund amount is ${t.micro}, the wage is ${c.wageMicro}` };
    if (String(t.nonce) !== '1') return { ok: false, reason: 'the pre-signed refund is not the escrow\'s first transaction (nonce 1)' };
    if (t.numSignatures !== 4) return { ok: false, reason: 'the pre-signed refund does not use the 4-signature set' };
    if (!c.taskId || t.memo !== `${c.custody === 3 ? 'QHR3' : 'QHR2'}:${c.taskId}`) return { ok: false, reason: 'the pre-signed refund does not carry this task\'s refund memo' };
    return { ok: true };
  }
  if (p.kind === 'policy_accept' || p.kind === 'policy_submit_proof') return policyFieldCheck(p, c);
  return { ok: false, reason: `unexpected action "${p.kind}": the worker never signs it` };
}

/** The worker's own contract calls (accept, submit_proof): my account sends them, on this task's policy contract, for this task, with my proof hash. */
function policyFieldCheck(p: Pending, c: Ctx): { ok: boolean; reason?: string } {
  const call = p.params?.call;
  if (!call || typeof call.paramHex !== 'string') return { ok: false, reason: 'the contract call is missing' };
  const accept = p.kind === 'policy_accept';
  if (call.sender !== c.workerAccount) return { ok: false, reason: `the call is sent from ${String(call.sender).slice(0, 8)}…, not from your account` };
  if (call.method !== (accept ? 'accept' : 'submit_proof')) return { ok: false, reason: `the entrypoint is "${call.method}", expected "${accept ? 'accept' : 'submit_proof'}"` };
  if (!c.policy?.taskId && c.policy?.taskId !== 0) return { ok: false, reason: 'this task has no contract task id to compare with' };
  if (c.policy.contract && call.contract && call.contract !== c.policy.contract) return { ok: false, reason: `the call targets ${call.contract}, this task lives on ${c.policy.contract}` };
  if (!call.sponsor) return { ok: false, reason: 'the call is not sponsored, it would cost you a fee' };
  const hex = call.paramHex as string;
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length !== (accept ? 16 : 80)) return { ok: false, reason: 'the call parameters have an unexpected size' };
  const id = BigInt('0x' + (hex.slice(0, 16).match(/../g) ?? []).reverse().join(''));
  if (id !== BigInt(c.policy.taskId)) return { ok: false, reason: `the call is for contract task ${id}, this task is ${c.policy.taskId}` };
  if (!accept) {
    if (!c.proofSha256) return { ok: false, reason: 'I do not know the hash of the photo I sealed, so I cannot check the proof hash' };
    if (hex.slice(16).toLowerCase() !== c.proofSha256.toLowerCase()) return { ok: false, reason: 'the proof hash in the call is not the hash of the photo sealed in this browser' };
  }
  if (Number(call.expirySec) < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'the request has expired' };
  return { ok: true };
}

/** Recomputes the sponsored contract-call digest from its parameters (the same transaction the service describes). */
async function recomputePolicy(sdk: any, call: any): Promise<string> {
  const [index, subindex] = String(call.contract).replace(/[<>]/g, '').split(',').map(x => BigInt(x));
  let d: Uint8Array | undefined;
  const tx = sdk.Transaction.updateContract({ amount: sdk.CcdAmount.zero(), address: sdk.ContractAddress.create(index, subindex), receiveName: sdk.ReceiveName.fromString(`qhands_policy.${call.method}`), message: sdk.Parameter.fromHexString(call.paramHex) }, sdk.Energy.create(BigInt(call.energy)))
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(call.sender), nonce: sdk.SequenceNumber.create(BigInt(call.nonce)), expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(call.expirySec)) })
    .addMultiSig(1n).addSponsor(sdk.AccountAddress.fromBase58(call.sponsor)).build();
  try { await sdk.Transaction.sign(tx, { getSignatureCount: () => 1n, sign: async (dg: ArrayBuffer) => { d = new Uint8Array(dg); throw new Error('captured'); } }); } catch (e) { if (!d) throw e; }
  return bytesHex(d!);
}

/** What the wallet will be asked to sign: the sponsored transaction JSON must be the very call that was checked (same digest). */
export async function verifyWalletTx(txJson: string, digest: string, deepDigest?: (txJson: string) => Promise<string>): Promise<{ ok: boolean; reason?: string }> {
  try {
    const d = await (deepDigest ?? walletTxDigest)(txJson);
    return d.toLowerCase() === digest.toLowerCase() ? { ok: true } : { ok: false, reason: 'the transaction the wallet would sign is not the call I checked (digest differs)' };
  } catch { return { ok: false, reason: 'I could not read the transaction the wallet would sign' }; }
}
async function walletTxDigest(txJson: string): Promise<string> {
  const sdk: any = await import('@concordium/web-sdk');
  const signable = sdk.Transaction.fromJSONString(txJson, sdk.Transaction.signableFromJSON);
  let d: Uint8Array | undefined;
  try { await sdk.Transaction.sign(signable, { getSignatureCount: () => 1n, sign: async (dg: ArrayBuffer) => { d = new Uint8Array(dg); throw new Error('captured'); } }); } catch (e) { if (!d) throw e; }
  return bytesHex(d!);
}

const bytesHex = (u: Uint8Array) => Array.from(u, b => b.toString(16).padStart(2, '0')).join('');

async function recompute(p: Pending): Promise<string> {
  const sdk: any = await import('@concordium/web-sdk');
  if (p.kind === 'escrow_deploy') {
    const parsed = JSON.parse(p.params.payloadJson, bigintReviver);
    const payload = { ...parsed, expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(p.params.expirySec)) };
    const cpk = payload.unsignedCdi?.credentialPublicKeys;
    const k = p.params.publicKeys; const v3 = !k.agent && !!k.workerB; const v2 = !!k.workerB && !v3; const order = v3 ? [k.worker, k.workerB, k.verifierA, k.verifierB] : v2 ? [k.agent, k.worker, k.verifierA, k.verifierB, k.workerB] : [k.agent, k.worker, k.verifierA, k.verifierB];
    if (!cpk || cpk.threshold !== (v2 || v3 ? 4 : 3) || Object.keys(cpk.keys).length !== order.length) throw Object.assign(new Error(v3 ? 'the credential is not 4 keys with threshold 4' : v2 ? 'the credential is not 5 keys with threshold 4' : 'the credential is not 4 keys with threshold 3'), { mismatch: true });
    order.forEach((key, i) => { if (cpk.keys[i]?.verifyKey !== key) throw Object.assign(new Error(`key ${i} in the payload differs from the announced key`), { mismatch: true }); });
    if (sdk.getAccountAddress(payload.unsignedCdi.credId).address !== p.params.address) throw Object.assign(new Error('the announced address does not match the credential'), { mismatch: true });
    return bytesHex(sdk.getCredentialDeploymentSignDigest(payload));
  }
  if (p.kind === 'policy_accept' || p.kind === 'policy_submit_proof') return recomputePolicy(sdk, p.params.call);
  const t = p.params; let d: Uint8Array | undefined;
  const ops = sdk.Cbor.encode([{ [sdk.TokenOperationType.Transfer]: { amount: sdk.TokenAmount.create(BigInt(t.micro), 6), recipient: sdk.CborAccountAddress.fromAccountAddress(sdk.AccountAddress.fromBase58(t.recipient)), ...(t.memo ? { memo: sdk.CborMemo.fromString(t.memo) } : {}) } }]);
  const tx = sdk.Transaction.tokenUpdate({ tokenId: sdk.TokenId.fromString('EUDemo'), operations: ops })
    .addMetadata({ sender: sdk.AccountAddress.fromBase58(t.sender), nonce: sdk.SequenceNumber.create(BigInt(t.nonce)), expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(t.expirySec)) })
    .addMultiSig(BigInt(t.numSignatures)).addSponsor(sdk.AccountAddress.fromBase58(t.sponsor)).build();
  try { await sdk.Transaction.sign(tx, { getSignatureCount: () => 1n, sign: async (dg: ArrayBuffer) => { d = new Uint8Array(dg); throw new Error('captured'); } }); } catch (e) { if (!d) throw e; }
  return bytesHex(d!);
}

export async function verifyBeforeSign(p: Pending, c: Ctx, deepCheck: (p: Pending) => Promise<string> = recompute): Promise<Verdict> {
  const f = fieldCheck(p, c);
  if (!f.ok) return { ok: false, reason: f.reason, deep: 'fields-only' };
  try {
    const d = await deepCheck(p);
    if (d.toLowerCase() !== p.digest.toLowerCase()) return { ok: false, reason: 'the digest does not match the parameters (recomputed in your browser)', deep: 'recomputed' };
    return { ok: true, deep: 'recomputed' };
  } catch (e) {
    if ((e as { mismatch?: boolean }).mismatch) return { ok: false, reason: (e as Error).message, deep: 'recomputed' };
    return { ok: true, deep: 'fields-only', note: 'Could not load the Concordium SDK here, so the digest was not recomputed. The fields were checked.' };
  }
}
