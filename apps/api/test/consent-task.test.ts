import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEdKey, signControl, signDigestHex, localKeySigner, verifyAttestTx, ConsentLedger, consentAnchorHex, questionHashHex, hireHumanQuestion, fundMemo, parseFundMemo, FUND_MEMO_MAX_BYTES, type ConsentAnchorRead } from '@qhands/chain';
import { generateHybridKeys, generateHistoryKeys, hybridVerify, ReceiptSchema } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, ApiError, AgentSide, WorkerSide, DevVerifier } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';

/** In this rig the registry owner of token 7002 is ADDR.agent (fakeRegistry default); it also funds. */
const OWNER = ADDR.agent;
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };
const QUESTION = 'Is the cafe open, and what is the special?';
const fakeVerifyEscrow = ((prep: any, expected: any) => {
  for (const r of ['agent', 'worker'] as const) if (expected[r] && prep.publicKeys[r] !== expected[r]) return { ok: false, reason: `${r} key is not the expected key` };
  return { ok: true };
}) as never;
const code = async (p: Promise<unknown>) => { try { await p; return 'NO ERROR'; } catch (e) { return e instanceof ApiError ? (e.body.error as string) : String((e as Error).message ?? e); } };
const TX = (n: number) => n.toString(16).padStart(2, '0').repeat(32);

/** Policy-mode rig with a fake on-chain anchor reader. */
class CRig {
  chain = new FakeChain(); offsetMs = 0; fundingKey = newEdKey(); workerAcct = newEdKey(); workerKey = newEdKey();
  book = new TaskBook(':memory:');
  anchors = new Map<string, ConsentAnchorRead>();
  ledger: ConsentLedger;
  policy = new FakePolicy(this.chain, () => this.now().getTime());
  vf = fakeVerifier(this.chain, { now: () => this.now(), policy: this.policy });
  hands: Hands; http: HandsHttp; agent: AgentSide; worker: WorkerSide;
  constructor(o: { ledger?: ConsentLedger } = {}) {
    this.ledger = o.ledger ?? new ConsentLedger();
    this.chain.fundingKeys.set(ADDR.agent, this.fundingKey.publicKey); this.chain.listed.add(ADDR.agent);
    this.chain.fundingKeys.set(ADDR.worker, this.workerAcct.publicKey);
    this.hands = new Hands({ book: this.book, chain: this.chain, policy: this.policy, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), historyKeys: generateHistoryKeys(),
      verifier: this.vf.core, now: () => this.now(), cfg: { arbiterSecret: 'arbiter-test-secret', custodyV3: true }, consent: { ledger: this.ledger, read: async tx => this.anchors.get(tx) ?? { found: false } } });
    this.http = new HandsHttp(createApp(this.hands));
    const attestOk = (h: string, x: { kind: 'release' | 'refund'; policyTaskId: string }) => verifyAttestTx(h, { ...x, verifier: this.policy.verifier, read: t => this.policy.readTx(t) });
    this.agent = new AgentSide(this.http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, this.fundingKey.signingKey), verifyAttest: attestOk,
      control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, this.fundingKey.signingKey)]) as never, signDigest: d => signDigestHex(d, this.fundingKey.signingKey) } }, fakeVerifyEscrow);
    this.worker = new WorkerSide(this.http, ADDR.worker, this.workerKey, fakeVerifyEscrow, { accountKey: this.workerAcct.signingKey, verifyAttest: attestOk });
  }
  now() { return new Date(Date.now() + this.offsetMs); }
  deadline = new Date(Date.now() + 2 * 3600_000).toISOString();
  question(wageMicro = '1500000') { return hireHumanQuestion({ agentToken: '7002', question: QUESTION, place: PLACE, radiusM: 300, wageMicro, deadline: this.deadline }); }
  /** A finalized QHC1 anchor on the fake chain. */
  anchor(tx: string, o: { sender?: string; wageMicro?: string; ageMs?: number } = {}) {
    this.anchors.set(tx, { found: true, dataHex: consentAnchorHex(questionHashHex(this.question(o.wageMicro))), sender: o.sender ?? OWNER, blockTimeMs: Date.now() - (o.ageMs ?? 60_000) });
  }
  /** POST /tasks exactly as AgentSide.hire builds it, plus consentTx; the agent keeps the task key so advance() works. */
  async hire(consentTx?: string) {
    const a = this.agent as any;
    const ch = await this.http.get(`/agent-challenge?agentToken=7002&account=${ADDR.agent}`);
    const body = { control: { account: ADDR.agent, challenge: ch.challenge, signature: await signControl(ADDR.agent, ch.challenge, [localKeySigner(0, this.fundingKey.signingKey)]) },
      agentToken: '7002', agentAccount: ADDR.agent, agentPublicKey: a.escrowKey.publicKey, agentKemPublicKey: Buffer.from(a.kem.publicKey).toString('hex'),
      question: QUESTION, place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: this.deadline, ...(consentTx ? { consentTx } : {}) };
    const r = await this.http.post('/tasks', body);
    a.keys.set(r.task.id, r.agentKey);
    return r.task.id as string;
  }
  async toFunded(consentTx?: string) {
    const id = await this.hire(consentTx);
    expect(await this.agent.advance(id)).toEqual(['policy_post']);
    await this.worker.accept(id);
    expect((await this.worker.signPending()).sort()).toEqual(['escrow_deploy', 'policy_accept', 'refund_presign']);
    expect(await this.agent.advance(id)).toEqual(['fund']);
    return id;
  }
  photo = new Uint8Array(Buffer.from('synthetic test photo bytes '.repeat(500)));
  async toReleased(consentTx?: string) {
    const id = await this.toFunded(consentTx);
    await this.worker.submitProof(this.photo, Buffer.from((this.agent as any).kem.publicKey).toString('hex'), { capturedAt: this.now().toISOString(), lat: PLACE.lat + 0.0001, lon: PLACE.lon, dwellSeconds: 60 });
    await this.agent.approve(id, { retries: 0 });
    await this.worker.signPending({ expectRelease: { escrow: (await this.agent.status(id)).escrowAccount, micro: '1500000' } });
    expect((await this.agent.status(id)).status).toBe('released');
    return id;
  }
}

describe('createTask without consentTx is unchanged', () => {
  it('policy mode: no consent event; the fund memo names the task (QHF0)', async () => {
    const r = new CRig(); const id = await r.toFunded();
    expect(r.hands.consentFor(id)).toBeNull();
    const t = await r.agent.status(id);
    expect(((await r.chain.readTransfer(t.txs.fund.hash)).transfers[0] as { memo?: string }).memo).toBe(`QHF0:${t.id}`);
  });
});

describe('createTask with consentTx: re-verified on chain, single use', () => {
  it('a valid anchor from the registry owner is accepted, stored on the task and used up', async () => {
    const r = new CRig(); r.anchor(TX(1));
    const id = await r.hire(TX(1));
    expect(r.hands.consentFor(id)).toEqual({ tx: TX(1), questionHash: questionHashHex(r.question()) });
    expect(r.ledger.has(TX(1))).toBe(true);
  });
  it('replayed: the same anchor cannot post a second task', async () => {
    const r = new CRig(); r.anchor(TX(2));
    await r.hire(TX(2));
    expect(await code(r.hire(TX(2)))).toBe('consent_replayed');
    expect(r.book.listTasks()).toHaveLength(1);
  });
  it('replayed across doors: an anchor already used at the MCP door (same ledger file) is refused here', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'qh-consent-')), 'consent-ledger.json');
    const mcpDoor = new ConsentLedger(file); const r = new CRig({ ledger: new ConsentLedger(file) }); r.anchor(TX(3));
    mcpDoor.consume(TX(3));
    expect(await code(r.hire(TX(3)))).toBe('consent_replayed');
    expect(r.book.listTasks()).toHaveLength(0);
  });
  it('wrong sender: an anchor not sent from the registry owner account is refused and nothing is stored', async () => {
    const r = new CRig(); r.anchor(TX(4), { sender: ADDR.worker });
    expect(await code(r.hire(TX(4)))).toBe('consent_wrong_signer');
    expect(r.book.listTasks()).toHaveLength(0); expect(r.ledger.has(TX(4))).toBe(false);
  });
  it('wrong question hash: an anchor for another wage is refused', async () => {
    const r = new CRig(); r.anchor(TX(5), { wageMicro: '1000000' });
    expect(await code(r.hire(TX(5)))).toBe('consent_wrong_question');
    expect(r.book.listTasks()).toHaveLength(0);
  });
  it('not found and expired are refused by name', async () => {
    const r = new CRig();
    expect(await code(r.hire(TX(6)))).toBe('consent_not_found');
    r.anchor(TX(7), { ageMs: 2 * 3600_000 });
    expect(await code(r.hire(TX(7)))).toBe('consent_expired');
  });
  it('a refused post (policy preflight) does not use the consent up', async () => {
    const r = new CRig(); r.anchor(TX(8));
    r.policy.controllers.set('7002', new Set(['someone-else']));
    expect(await code(r.hire(TX(8)))).toBe('policy_refused');
    expect(r.ledger.has(TX(8))).toBe(false);
    r.policy.controllers.delete('7002');
    await r.hire(TX(8)); expect(r.ledger.has(TX(8))).toBe(true);
  });
});

describe('fund memo and receipt of a task approved with consent', () => {
  it('the funding transfer carries QHF1:<consent tx> (69 bytes) and the receipt carries the consent inside the signed part', async () => {
    const r = new CRig(); r.anchor(TX(9));
    const id = await r.toReleased(TX(9));
    const t = await r.agent.status(id);
    const memo = ((await r.chain.readTransfer(t.txs.fund.hash)).transfers[0] as { memo?: string }).memo as string;
    expect(memo).toBe(fundMemo(TX(9))); expect(parseFundMemo(memo)).toBe(TX(9)); expect(Buffer.byteLength(memo)).toBe(69);
    const env = JSON.parse(r.hands.taskRow(id).receiptJson!);
    expect(env.receipt.consent).toEqual({ tx: TX(9), questionHash: questionHashHex(r.question()) });
    expect(hybridVerify(env)).toBe(true);
    expect(ReceiptSchema.parse(env.receipt).consent).toEqual(env.receipt.consent);
  });
  it('without consent the receipt has no consent field', async () => {
    const r = new CRig(); const id = await r.toReleased();
    expect('consent' in JSON.parse(r.hands.taskRow(id).receiptJson!).receipt).toBe(false);
  });
});

describe('fund memo', () => {
  it('is at most 69 bytes and refuses anything but a 64-hex tx hash', () => {
    expect(FUND_MEMO_MAX_BYTES).toBe(69);
    expect(fundMemo('AB'.repeat(32))).toBe('QHF1:' + 'ab'.repeat(32));
    expect(Buffer.byteLength(fundMemo(TX(1)))).toBeLessThanOrEqual(69);
    expect(() => fundMemo('ab'.repeat(31))).toThrow(/64 hex/); expect(() => fundMemo('zz'.repeat(32))).toThrow(/64 hex/);
    expect(parseFundMemo('HND1A:' + TX(1))).toBeNull(); expect(parseFundMemo(null)).toBeNull();
  });
});
