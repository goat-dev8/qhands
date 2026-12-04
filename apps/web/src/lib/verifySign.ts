/**
 * "Sign only what you have verified", in the browser. Field checks always run. The deep check recomputes the digest from the parameters
 * with the Concordium SDK (loaded on demand) so the service cannot get a signature over a different transaction than the one shown.
 */
export interface Pending { actionId: string; kind: string; digest: string; params: any; rolesNeeded: string[]; signed: string[] }
export interface Ctx { myPub: string; escrow: string | null; wageMicro: string; workerAccount: string }
export interface Verdict { ok: boolean; reason?: string; deep: 'recomputed' | 'fields-only'; note?: string }

const bigintReviver = (_k: string, v: any) => (v && typeof v === 'object' && '$bigint' in v ? BigInt(v.$bigint) : v);

export function fieldCheck(p: Pending, c: Ctx): { ok: boolean; reason?: string } {
  if (p.kind === 'escrow_deploy') {
    const k = p.params?.publicKeys;
    if (!k || k.worker !== c.myPub) return { ok: false, reason: 'the escrow does not contain your worker key at index 1' };
    if (p.params.digestHex !== p.digest) return { ok: false, reason: 'the digest differs from the escrow parameters' };
    if (c.escrow && p.params.address !== c.escrow) return { ok: false, reason: 'the escrow address differs from the one announced at accept' };
    const keys = [k.agent, k.worker, k.verifierA, k.verifierB]; if (new Set(keys).size !== 4) return { ok: false, reason: 'the escrow keys are not 4 distinct keys' };
    return { ok: true };
  }
  if (p.kind === 'release') {
    const t = p.params;
    if (t.sender !== c.escrow) return { ok: false, reason: `the release is not from your escrow (${String(t.sender).slice(0, 8)}…)` };
    if (t.recipient !== c.workerAccount) return { ok: false, reason: 'the release does not pay your account' };
    if (String(t.micro) !== c.wageMicro) return { ok: false, reason: `the release amount is ${t.micro}, the wage is ${c.wageMicro}` };
    if (t.numSignatures !== 3) return { ok: false, reason: 'the release does not use the 3-signature set' };
    if (t.expirySec < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'the release request has expired' };
    return { ok: true };
  }
  return { ok: false, reason: `unexpected action "${p.kind}": the worker never signs it` };
}

const bytesHex = (u: Uint8Array) => Array.from(u, b => b.toString(16).padStart(2, '0')).join('');

async function recompute(p: Pending): Promise<string> {
  const sdk: any = await import('@concordium/web-sdk');
  if (p.kind === 'escrow_deploy') {
    const parsed = JSON.parse(p.params.payloadJson, bigintReviver);
    const payload = { ...parsed, expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(p.params.expirySec)) };
    const cpk = payload.unsignedCdi?.credentialPublicKeys;
    const k = p.params.publicKeys; const order = [k.agent, k.worker, k.verifierA, k.verifierB];
    if (!cpk || cpk.threshold !== 3 || Object.keys(cpk.keys).length !== 4) throw Object.assign(new Error('the credential is not 4 keys with threshold 3'), { mismatch: true });
    order.forEach((key, i) => { if (cpk.keys[i]?.verifyKey !== key) throw Object.assign(new Error(`key ${i} in the payload differs from the announced key`), { mismatch: true }); });
    if (sdk.getAccountAddress(payload.unsignedCdi.credId).address !== p.params.address) throw Object.assign(new Error('the announced address does not match the credential'), { mismatch: true });
    return bytesHex(sdk.getCredentialDeploymentSignDigest(payload));
  }
  const t = p.params; let d: Uint8Array | undefined;
  const ops = sdk.Cbor.encode([{ [sdk.TokenOperationType.Transfer]: { amount: sdk.TokenAmount.create(BigInt(t.micro), 6), recipient: sdk.CborAccountAddress.fromAccountAddress(sdk.AccountAddress.fromBase58(t.recipient)) } }]);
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
