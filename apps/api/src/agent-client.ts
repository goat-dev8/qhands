import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { newEdKey, signDigestHex, verifyEscrowPayload, verifyTransferRequest, verifyPolicyCall, verifyAttestTx, approvalDigestHex, parseAttestMemo, presignedRefundMemo, type EdKey, type PreparedEscrow, type TransferParams, type PolicyCallParams } from '@qhands/chain';
import { generateKemKeypair, openProof, signHire, type KemKeypair, type HybridKeys } from '@qhands/receipt';
import { HandsHttp } from './client.js';

export interface AgentConfig {
  agentToken: string;
  /** account that holds the wage and pays the escrow (single key account) */
  agentAccount: string;
  /** signs a hex digest with the funding account key. The key itself never leaves the agent side. */
  signFunding: (digestHex: string) => Promise<string>;
  /** Proof of control of the registry token: an owner or agentWallet account key signs the server challenge (Concordium signMessage). */
  control?: { account: string; sign: (message: string) => Promise<Record<string, Record<string, string>>>; /** signs a transaction digest with the controlling account key (needed to send post_task) */ signDigest?: (digestHex: string) => Promise<string> };
  /** Q1: the agent's hybrid keys. Every hire request is signed with Ed25519 + ML-DSA-65. */
  hybridKeys?: HybridKeys;
  /** Checks an attest tx on chain before signing a memo-carrying refund. Defaults to reading the chain. */
  /** Reuse an earlier escrow key and KEM key (a long-running task that outlives the process, e.g. the no-show refund run). */
  escrowKey?: EdKey; kem?: KemKeypair;
  /** Keeps the escrow key, the KEM key and every task's agent key across restarts (the hosted MCP writes them to an encrypted state file). */
  store?: AgentKeyStore;
  verifyAttest?: (attestTx: string, o: { kind: 'release' | 'refund'; policyTaskId: string }) => Promise<{ ok: boolean; reason?: string }>;
}

/** What must survive a restart for open tasks to be approved, rejected or refunded: the escrow key, the KEM key that opens sealed proofs, and each task's agent key. Secret. */
export interface AgentKeySnapshot { v: 1; escrowKey: EdKey; kem: { publicKey: string; secretKey: string }; tasks: Record<string, string> }
export interface AgentKeyStore { load(): AgentKeySnapshot | null; save(s: AgentKeySnapshot): void }
/** A mode-600 JSON file (on the hosted API it sits in the data directory, which is stored encrypted in Postgres). */
export function fileKeyStore(path: string): AgentKeyStore {
  return {
    load: () => { if (!existsSync(path)) return null; const j = JSON.parse(readFileSync(path, 'utf8')) as AgentKeySnapshot; return j?.v === 1 && j.escrowKey && j.kem ? j : null; },
    save: s => { mkdirSync(dirname(path), { recursive: true }); const tmp = path + '.tmp'; writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); renameSync(tmp, path); },
  };
}

/** Agent side of the protocol (what the MCP server does for an AI agent). Signs only requests it has verified. */
export class AgentSide {
  readonly escrowKey: EdKey;
  readonly kem: KemKeypair;
  private keys = new Map<string, string>(); // taskId -> agent key
  constructor(private http: HandsHttp, readonly cfg: AgentConfig, private verifyEscrow: typeof verifyEscrowPayload = verifyEscrowPayload) {
    const snap = cfg.store?.load() ?? null;
    const hex = (u: Uint8Array) => Buffer.from(u).toString('hex'), unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
    this.escrowKey = cfg.escrowKey ?? snap?.escrowKey ?? newEdKey();
    this.kem = cfg.kem ?? (snap ? { publicKey: unhex(snap.kem.publicKey), secretKey: unhex(snap.kem.secretKey) } : generateKemKeypair());
    if (snap && !cfg.escrowKey && !cfg.kem) for (const [id, k] of Object.entries(snap.tasks)) this.keys.set(id, k);
    this.persist = () => cfg.store?.save({ v: 1, escrowKey: this.escrowKey, kem: { publicKey: hex(this.kem.publicKey), secretKey: hex(this.kem.secretKey) }, tasks: Object.fromEntries(this.keys) });
    if (cfg.store && !snap) this.persist();
  }
  private readonly persist: () => void;
  /** Task ids this agent holds keys for. */
  get taskIds(): string[] { return [...this.keys.keys()]; }

  private hdr = (taskId: string) => { const k = this.keys.get(taskId); if (!k) throw new Error('unknown task for this agent: ' + taskId); return { 'x-agent-key': k }; };
  adopt(taskId: string, agentKey: string) { this.keys.set(taskId, agentKey); this.persist(); }

  async hire(i: { question: string; place: { lat: number; lon: number; label?: string }; radiusM: number; wageMicro: string; deadline: string; country?: string; agentClient?: string; agentModel?: string; consentTx?: string }) {
    let control: unknown;
    if (this.cfg.control) {
      const ch = await this.http.get(`/agent-challenge?agentToken=${encodeURIComponent(this.cfg.agentToken)}&account=${encodeURIComponent(this.cfg.control.account)}`);
      control = { account: this.cfg.control.account, challenge: ch.challenge, signature: await this.cfg.control.sign(ch.challenge) };
    }
    const body: Record<string, unknown> = {
      control, ...(i.country ? { country: i.country } : {}), ...(i.agentClient ? { agentClient: i.agentClient } : {}), ...(i.agentModel ? { agentModel: i.agentModel } : {}), ...(i.consentTx ? { consentTx: i.consentTx } : {}),
      agentToken: this.cfg.agentToken, agentAccount: this.cfg.agentAccount, agentPublicKey: this.escrowKey.publicKey,
      agentKemPublicKey: Buffer.from(this.kem.publicKey).toString('hex'), question: i.question, place: { label: '', ...i.place }, radiusM: i.radiusM, wageMicro: i.wageMicro, deadline: i.deadline,
    };
    if (this.cfg.hybridKeys) body.hybrid = signHire(JSON.parse(JSON.stringify(body)), this.cfg.agentToken, this.cfg.hybridKeys);
    const r = await this.http.post('/tasks', body);
    this.keys.set(r.task.id, r.agentKey); this.persist();
    return r;
  }

  who(taskId: string) { return this.http.get(`/tasks/${taskId}/who`); }
  /** The registry owner's own Verify & Access proof for an agent token (VRA, VAA, QHO1 binding anchor), or ownerProof null. */
  ownerProof(token: string) { return this.http.get(`/agents/${encodeURIComponent(token)}/owner-proof`); }
  art12(taskId: string) { return this.http.get(`/records/${taskId}/art12.json`, this.hdr(taskId)); }

  status(taskId: string) { return this.http.get(`/tasks/${taskId}`).then(r => r.task); }

  /** Signs every open request addressed to the agent after verifying it. Returns the kinds signed. */
  async advance(taskId: string): Promise<string[]> {
    const task = await this.status(taskId);
    const { pending } = await this.http.get(`/tasks/${taskId}/pending?role=agent`, this.hdr(taskId));
    const done: string[] = [];
    for (const p of pending) {
      let sig: string;
      if (p.kind === 'escrow_deploy') {
        const v = this.verifyEscrow(p.params as PreparedEscrow, { agent: this.escrowKey.publicKey });
        if (!v.ok) throw new Error('refusing to sign escrow deployment: ' + v.reason);
        sig = await signDigestHex(p.digest, this.escrowKey.signingKey);
      } else if (p.kind === 'fund') {
        const v = await verifyTransferRequest(p.params as TransferParams, p.digest, { sender: this.cfg.agentAccount, recipient: task.escrowAccount, micro: task.wageMicro, numSignatures: 1 });
        if (!v.ok) throw new Error('refusing to fund: ' + v.reason);
        sig = await this.cfg.signFunding(p.digest);
      } else if (p.kind === 'policy_post') {
        const ctl = this.cfg.control; if (!ctl?.signDigest) throw new Error('post_task needs the controlling account key (control.signDigest)');
        const v = await verifyPolicyCall((p.params as { call: PolicyCallParams }).call, p.digest, { sender: ctl.account, method: 'post_task', params: { agentToken: this.cfg.agentToken, escrow: task.escrowAccount, wage: task.wageMicro, deadlineMs: Date.parse(task.deadline), country: task.policy?.country ?? '00' } });
        if (!v.ok) throw new Error('refusing to sign post_task: ' + v.reason);
        sig = await ctl.signDigest(p.digest);
      } else if (p.kind === 'refund') {
        const v2 = task.custody?.version === 2;
        // custody v2: the refund is the exact transfer the worker pre-signed at accept (fixed memo QHR2:<taskId>, 4 signatures)
        const v = await verifyTransferRequest(p.params as TransferParams, p.digest, { sender: task.escrowAccount, recipient: this.cfg.agentAccount, micro: task.wageMicro, numSignatures: v2 ? 4 : 3, ...(v2 ? { memo: presignedRefundMemo(task.id) } : {}) });
        if (!v.ok) throw new Error('refusing to sign refund: ' + v.reason);
        if (task.policy) {
          const m = v2 ? (task.policy.txs?.attest?.hash ?? null) : parseAttestMemo((p.params as TransferParams).memo);
          if (!m) throw new Error('refusing to sign refund: the transfer memo does not carry an attest tx hash');
          const a = await (this.cfg.verifyAttest ?? ((h, o) => verifyAttestTx(h, o)))(m, { kind: 'refund', policyTaskId: String(task.policy.taskId) });
          if (!a.ok) throw new Error('refusing to sign refund: attest tx check failed: ' + a.reason);
        }
        sig = await signDigestHex(p.digest, this.escrowKey.signingKey);
      } else throw new Error('agent was asked to sign an unexpected action: ' + p.kind);
      await this.http.post(`/tasks/${taskId}/signatures`, { role: 'agent', actionId: p.actionId, signature: sig }, this.hdr(taskId));
      done.push(p.kind);
    }
    return done;
  }

  /** Decrypts the worker's sealed proof locally. Returns the plaintext bytes and the capture metadata. */
  async openProof(taskId: string) {
    const r = await this.http.get(`/tasks/${taskId}/sealed-proof`, this.hdr(taskId));
    return { photo: openProof(r.sealed, this.kem.secretKey, taskId), meta: r.meta, sealed: r.sealed };
  }
  /** Policy mode: signs approvalDigestHex(policyTaskId, proofHash) with the escrow key; retries while the worker's submit_proof is still being sent. */
  async approve(taskId: string, o: { retries?: number; delayMs?: number } = {}) {
    const task = await this.status(taskId);
    const body = task.policy && task.proof ? { approvalSig: await signDigestHex(approvalDigestHex(String(task.policy.taskId), task.proof.plaintextSha256), this.escrowKey.signingKey) } : {};
    for (let i = 0; ; i++) {
      try { return await this.http.post(`/tasks/${taskId}/approve`, body, this.hdr(taskId)); }
      catch (e: any) { if (e?.body?.error !== 'policy_pending' || i >= (o.retries ?? 20)) throw e; await new Promise(r => setTimeout(r, o.delayMs ?? 3000)); }
    }
  }
  /**
   * Rejects a submitted proof. When the task is on qhands_policy the rejection is signed with the escrow key announced at hire:
   * disputeSig over sha256("QHD1|<policyTaskId>|<proofHash or none>|<sha256(reason)>"), which verifier A requires before it attests an arbiter refund.
   */
  async reject(taskId: string, reason: string) {
    const v = await this.http.get(`/tasks/${taskId}`); const t = (v?.task ?? v) as { policy?: { taskId?: string | number | null } | null; proof?: { plaintextSha256?: string | null } | null };
    const ptid = t?.policy?.taskId; let disputeSig: string | undefined;
    if (ptid !== undefined && ptid !== null && ptid !== '') {
      const ph = t.proof?.plaintextSha256 ? t.proof.plaintextSha256.toLowerCase() : 'none';
      const digest = createHash('sha256').update(`QHD1|${ptid}|${ph}|${createHash('sha256').update(reason).digest('hex')}`).digest('hex');
      disputeSig = await signDigestHex(digest, this.escrowKey.signingKey);
    }
    return this.http.post(`/tasks/${taskId}/reject`, { reason, ...(disputeSig ? { disputeSig } : {}) }, this.hdr(taskId));
  }
  proofPage(taskId: string, live = true) { return this.http.get(`/proof/${taskId}${live ? '' : '?live=0'}`); }
}
