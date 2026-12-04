import { CURRENT_POLICY_INSTANCE } from '@qhands/chain';
import { createHash, randomBytes } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { verifyKeySig, policyCallDigest, decodePolicyParam, type PolicyCallParams, type PolicyTx, type PolicyTask, type PolicyWorker, type PolicyRead } from '@qhands/chain';
import type { PolicyPort } from '../src/ports.js';
import type { PolicyClient } from '@qhands/verifier';
import type { FakeChain } from './fake-chain.js';

const DAY = 24 * 3600_000;
/**
 * In-memory qhands_policy with the contract's rules (status machine, worker record validity and residence, self-dealing, deadlines,
 * refund grace). One object serves as the API's PolicyPort and as the verifier's PolicyClient, so both see the same "chain".
 * It is a test double: the real contract is exercised by the contract's own 43 tests and the testnet runs.
 */
export class FakePolicy implements PolicyPort, PolicyClient {
  verifier = 'VERIFIER_ACCOUNT_FAKE_00000000000000000000000000';
  tasks = new Map<string, PolicyTask & { poster: string }>();
  workers = new Map<string, PolicyWorker>();
  txs = new Map<string, PolicyTx>();
  next = 1; nonce = 0; calls: { method: string; sender: string; ok: boolean; reject: string | null }[] = [];
  constructor(private chain: FakeChain, public now: () => number = () => Date.now(), public controllers = new Map<string, Set<string>>()) {}

  async verifierAddress() { return this.verifier; }
  async verifierAccount() { return this.verifier; }
  async prepareCall(o: { sender: string; method: string; paramHex: string }): Promise<PolicyCallParams> {
    return { sender: o.sender, method: o.method, paramHex: o.paramHex, nonce: String(++this.nonce), expirySec: Math.floor(Date.now() / 1000) + 1800, energy: '10000', sponsor: o.sender === this.verifier ? null : this.chainSponsor() };
  }
  private chainSponsor() { return '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE'; }
  async digest(p: PolicyCallParams) { return policyCallDigest(p); }

  private run(sender: string, method: string, paramHex: string): { ok: boolean; reject: string | null; events: string[] } {
    const b = Buffer.from(paramHex, 'hex'); const now = this.now(); const R = (reject: string) => ({ ok: false, reject, events: [] as string[] });
    const task = (id: string) => this.tasks.get(id);
    if (method === 'record_worker' && sender !== this.verifier) return R('NotVerifier');
    return this.dispatch(sender, method, b, now, R, task);
  }
  private dispatch(sender: string, method: string, b: Buffer, now: number, R: (s: string) => { ok: boolean; reject: string | null; events: string[] }, task: (id: string) => (PolicyTask & { poster: string }) | undefined): { ok: boolean; reject: string | null; events: string[] } {
    const ok = (events: string[] = []) => ({ ok: true, reject: null, events });
    if (method === 'record_worker') {
      const acct = decodeAccount(b.subarray(0, 32));
      this.workers.set(acct, { vaaTx: b.subarray(32, 64).toString('hex'), expiresMs: Number(b.readBigUInt64LE(64)), residence: b.subarray(72, 74).toString('ascii') });
      return ok(['02']);
    }
    if (method === 'post_task') {
      const d = decodePolicyParam('post_task', b.toString('hex'))!;
      const allowed = this.controllers.get(String(d.agentToken));
      if (allowed && !allowed.has(sender)) return R('NotAgentController');
      const id = String(this.next++);
      this.tasks.set(id, { agentToken: String(d.agentToken), agentAccount: sender, poster: sender, escrow: String(d.escrow), wage: String(d.wage), deadlineMs: Number(d.deadlineMs), country: String(d.country), worker: null, status: 'Posted', proofHash: null, blind: false, workerToken: null });
      const ev = Buffer.alloc(9); ev[0] = 3; ev.writeBigUInt64LE(BigInt(id), 1);
      return ok([ev.toString('hex')]);
    }
    const id = b.readBigUInt64LE(0).toString(); const t = task(id);
    if (method === 'accept') {
      if (!t) return R('TaskNotFound');
      const w = this.workers.get(sender); if (!w) return R('WorkerNotVerified');
      if (w.expiresMs <= now) return R('WorkerExpired');
      if (t.country !== '00' && w.residence !== t.country) return R('WrongResidence');
      if (sender === t.agentAccount) return R('SelfDealing');
      if (t.status !== 'Posted') return R('BadStatus');
      if (now > t.deadlineMs) return R('PastDeadline');
      t.worker = sender; t.status = 'Accepted'; return ok();
    }
    if (method === 'submit_proof') {
      if (!t) return R('TaskNotFound'); if (t.worker !== sender) return R('NotWorker'); if (t.status !== 'Accepted') return R('BadStatus'); if (now > t.deadlineMs) return R('PastDeadline');
      t.proofHash = b.subarray(8, 40).toString('hex'); t.status = 'ProofSubmitted'; return ok();
    }
    if (sender !== this.verifier) return R('NotVerifier');
    if (method === 'attest_release') {
      if (!t) return R('TaskNotFound'); if (t.status !== 'ProofSubmitted') return R('BadStatus');
      const w = this.workers.get(t.worker!); if (!w) return R('WorkerNotVerified'); if (w.expiresMs <= now) return R('WorkerExpired');
      t.status = 'Released'; return ok();
    }
    if (method === 'attest_refund') {
      if (!t) return R('TaskNotFound'); const dispute = b[8] === 1;
      if (t.status === 'Released' || t.status === 'Refunded') return R('BadStatus');
      if (!dispute && !(['Posted', 'Accepted'].includes(t.status) && now > t.deadlineMs + DAY)) return R('RefundNotDue');
      t.status = 'Refunded'; return ok();
    }
    return R('InvalidParam');
  }

  private record(sender: string, method: string, paramHex: string, ok: boolean, reject: string | null, events: string[]): PolicyTx {
    const hash = createHash('sha256').update(method + paramHex + ++this.nonce + randomBytes(4).toString('hex')).digest('hex');
    const tx: PolicyTx = { hash, explorer: '', ok, reject, sender, method, paramHex, events, costMicro: '0', sponsorCostMicro: '0', ms: 1, contract: ok ? (this.contractOverride ?? CURRENT_POLICY_INSTANCE) : null };
    this.txs.set(hash, tx); this.calls.push({ method, sender, ok, reject }); return tx;
  }
  async submit(p: PolicyCallParams, sig: string, digest: string): Promise<PolicyTx> {
    const key = (await this.chain.readEscrowStructure(p.sender)).keys[0];
    if (digest !== (await policyCallDigest(p)) || !key || !verifyKeySig(digest, sig, key)) throw new Error('Verification failed: bad sender signature');
    const r = this.run(p.sender, p.method, p.paramHex); return this.record(p.sender, p.method, p.paramHex, r.ok, r.reject, r.events);
  }
  async send(method: 'record_worker' | 'attest_release' | 'attest_refund', paramHex: string): Promise<PolicyTx> {
    const r = this.run(this.verifier, method, paramHex); return this.record(this.verifier, method, paramHex, r.ok, r.reject, r.events);
  }
  async preflight(o: { sender: string; method: string; paramHex: string }) {
    // dry run: apply to a copy of the state
    const snap = structuredClone([...this.tasks]); const w = structuredClone([...this.workers]); const n = this.next;
    const r = this.run(o.sender, o.method, o.paramHex);
    this.tasks = new Map(snap); this.workers = new Map(w); this.next = n; return { ok: r.ok, reject: r.reject };
  }
  async viewTask(id: string): Promise<PolicyRead<PolicyTask>> { const t = this.tasks.get(String(id)); return t ? { ok: true, value: { ...t } } : { ok: false, reject: 'TaskNotFound' }; }
  async viewWorker(a: string): Promise<PolicyRead<PolicyWorker>> { const w = this.workers.get(a); return w ? { ok: true, value: { ...w } } : { ok: false, reject: 'WorkerNotFound' }; }
  contractOverride: string | null = null;
  /** wallet path: "sponsor-signed" call as JSON; walletSend plays the user's wallet (adds the sender signature and submits) */
  async sponsorForWallet(p: PolicyCallParams) { return JSON.stringify(p); }
  walletSend(json: string, over: Partial<PolicyCallParams> = {}): PolicyTx { const p = { ...JSON.parse(json), ...over } as PolicyCallParams; const r = this.run(p.sender, p.method, p.paramHex); return this.record(p.sender, p.method, p.paramHex, r.ok, r.reject, r.events); }
  async waitTx(h: string) { return this.readTx(h); }
  async readTx(h: string): Promise<PolicyTx> { const t = this.txs.get(h); if (!t) throw new Error('unknown tx'); return t; }
}
function decodeAccount(b: Buffer): string { return sdk.AccountAddress.fromBuffer(b as any).address; }
