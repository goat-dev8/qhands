import { signDigestHex, newEdKey, verifyPresignedRefund, verifyEscrowPayload, verifyTransferRequest, verifyPolicyCall, verifyAttestTx, parseAttestMemo, type PreparedEscrow, type TransferParams, type PolicyCallParams } from '@qhands/chain';
import { sealProof, type SealedProof } from '@qhands/receipt';
import { HandsHttp } from './client.js';

/**
 * Worker side of the protocol. Holds the worker's escrow key; signs only what it has verified.
 * This is what the M2 PWA does in the browser; here it is a scriptable client used by the E8 loop.
 */
export class WorkerSide {
  workerKey = '';
  nonceWord = '';
  taskId = '';
  proofSha256 = '';
  /**
   * `accountKey` is the worker ACCOUNT signing key (hex). It signs the sponsored `accept` and `submit_proof` transactions on the policy contract;
   * it never leaves this object. `verifyAttest` checks the attest tx before a memo-carrying release is signed (default: reads the chain).
   */
  constructor(private http: HandsHttp, readonly account: string, private key: { signingKey: string; publicKey: string }, private verifyEscrow: typeof verifyEscrowPayload = verifyEscrowPayload,
    private opts: { accountKey?: string; verifyAttest?: (attestTx: string, o: { kind: 'release' | 'refund'; policyTaskId: string }) => Promise<{ ok: boolean; reason?: string }> } = {}) {}

  /** Custody v2: the worker's second escrow key (index 4). Generated here, never leaves this object. */
  readonly keyB = newEdKey();
  async accept(taskId: string) {
    const r = await this.http.post(`/tasks/${taskId}/accept`, { workerAccount: this.account, workerPublicKey: this.key.publicKey, workerPublicKeyB: this.keyB.publicKey });
    this.taskId = taskId; this.workerKey = r.workerKey; this.nonceWord = r.nonceWord;
    return r;
  }
  private hdr = () => ({ 'x-worker-key': this.workerKey });

  /** Signs every open request addressed to the worker, after checking it is what it claims to be. Returns what was signed. */
  async signPending(opts: { escrowOk?: boolean; expectRelease?: { escrow: string; micro: string } } = {}): Promise<string[]> {
    const done: string[] = [];
    const { pending } = await this.http.get(`/tasks/${this.taskId}/pending?role=worker`, this.hdr());
    for (const p of pending) {
      if (p.kind === 'refund_presign') {
        // custody v2: the only refund the escrow can make without me: the whole wage back to the hirer, escrow nonce 1
        const task = (await this.http.get(`/tasks/${this.taskId}`)).task;
        const ver = task.custody?.version === 3 ? 3 : 2;
        const v = await verifyPresignedRefund(p.params as TransferParams, p.digest, { escrow: task.escrowAccount, agentAccount: task.agentAccount, micro: task.wageMicro, taskId: this.taskId, version: ver });
        if (!v.ok) throw new Error('refusing to pre-sign the refund: ' + v.reason);
        // custody v3: BOTH worker keys pre-sign the same fixed refund (the hirer holds no escrow key, so nobody else can complete it)
        await this.http.post(`/tasks/${this.taskId}/signatures`, { role: 'worker', actionId: p.actionId, signature: await signDigestHex(p.digest, this.key.signingKey), ...(ver === 3 ? { signatureB: await signDigestHex(p.digest, this.keyB.signingKey) } : {}) }, this.hdr());
        done.push(p.kind); continue;
      } else if (p.kind === 'escrow_deploy') {
        const prep = p.params as PreparedEscrow;
        const task = (await this.http.get(`/tasks/${this.taskId}`)).task;
        const v = this.verifyEscrow(prep, { worker: this.key.publicKey, ...(p.signatureB ? { workerB: this.keyB.publicKey } : {}) }, task.custody?.version ? { version: task.custody.version } : {});
        if (!v.ok) throw new Error('refusing to sign escrow deployment: ' + v.reason);
      } else if (p.kind === 'policy_accept' || p.kind === 'policy_submit_proof') {
        if (!this.opts.accountKey) throw new Error(`${p.kind} needs the worker account key`);
        const task = (await this.http.get(`/tasks/${this.taskId}`)).task;
        const isAccept = p.kind === 'policy_accept';
        const v = await verifyPolicyCall((p.params as { call: PolicyCallParams }).call, p.digest, { sender: this.account, method: isAccept ? 'accept' : 'submit_proof', params: { taskId: String(task.policy?.taskId), ...(isAccept ? {} : { proofHash: this.proofSha256 }) } });
        if (!v.ok) throw new Error(`refusing to sign ${isAccept ? 'accept' : 'submit_proof'}: ` + v.reason);
        await this.http.post(`/tasks/${this.taskId}/signatures`, { role: 'worker', actionId: p.actionId, signature: await signDigestHex(p.digest, this.opts.accountKey) }, this.hdr());
        done.push(p.kind); continue;
      } else if (p.kind === 'release') {
        const tp = p.params as TransferParams;
        const v = await verifyTransferRequest(tp, p.digest, { sender: opts.expectRelease?.escrow, recipient: this.account, micro: opts.expectRelease?.micro, numSignatures: p.signatureB ? 4 : 3 });
        if (!v.ok) throw new Error('refusing to sign release: ' + v.reason);
        const task = (await this.http.get(`/tasks/${this.taskId}`)).task;
        if (task.policy) {
          const m = parseAttestMemo(tp.memo);
          if (!m) throw new Error('refusing to sign release: the transfer memo does not carry an attest tx hash');
          const a = await (this.opts.verifyAttest ?? ((h, o) => verifyAttestTx(h, o)))(m, { kind: 'release', policyTaskId: String(task.policy.taskId) });
          if (!a.ok) throw new Error('refusing to sign release: attest tx check failed: ' + a.reason);
        }
      } else throw new Error('worker was asked to sign an unexpected action: ' + p.kind);
      await this.http.post(`/tasks/${this.taskId}/signatures`, { role: 'worker', actionId: p.actionId, signature: await signDigestHex(p.digest, this.key.signingKey), ...(p.signatureB ? { signatureB: await signDigestHex(p.digest, this.keyB.signingKey) } : {}) }, this.hdr());
      done.push(p.kind);
    }
    return done;
  }

  /** Seals the photo to the agent's KEM key and submits it with the capture metadata. */
  async submitProof(photo: Uint8Array, agentKemPublicKeyHex: string, meta: { capturedAt: string; lat: number; lon: number; dwellSeconds: number; nonceWord?: string }) {
    const sealed: SealedProof = sealProof(photo, new Uint8Array(Buffer.from(agentKemPublicKeyHex, 'hex')), this.taskId);
    this.proofSha256 = sealed.plaintextSha256;
    const r = await this.http.post(`/tasks/${this.taskId}/proof`, { sealed, meta: { nonceWord: meta.nonceWord ?? this.nonceWord, capturedAt: meta.capturedAt, lat: meta.lat, lon: meta.lon, dwellSeconds: meta.dwellSeconds } }, this.hdr());
    if (r.awaiting && this.opts.accountKey) await this.signPending(); // sign submit_proof for the policy contract
    return r;
  }
}
