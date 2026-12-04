import { describe, it, expect } from 'vitest';
import { KEY_INDEX_V2, ESCROW_THRESHOLD_V2, presignedRefundParams, verifyPresignedRefund, escrowStructureMatches, custodyVersionOf, presignedRefundMemo, PRESIGNED_REFUND_VALID_DAYS_AFTER_DEADLINE } from '../src/escrow.js';
import { transferDigest } from '../src/tx.js';

/**
 * Custody v2: 5 keys {agent=0, worker=1, verifierA=2, verifierB=3, workerB=4}, credential threshold 4.
 * The chain accepts a spend iff at least 4 distinct valid keys signed it. Every subset is enumerated.
 */
const names = ['agent', 'worker', 'verifierA', 'verifierB', 'workerB'] as const;
const subsets = (): number[][] => { const out: number[][] = []; for (let m = 1; m < 32; m++) out.push([0, 1, 2, 3, 4].filter(i => m & (1 << i))); return out; };
const valid = (s: number[]) => s.length >= ESCROW_THRESHOLD_V2;
const TEAM = [KEY_INDEX_V2.agent, KEY_INDEX_V2.verifierA, KEY_INDEX_V2.verifierB];
const isVerifier = (i: number) => i === KEY_INDEX_V2.verifierA || i === KEY_INDEX_V2.verifierB;
const isWorker = (i: number) => i === KEY_INDEX_V2.worker || i === KEY_INDEX_V2.workerB;

describe('custody v2 signer subsets (5 keys, threshold 4)', () => {
  it('layout', () => {
    expect(ESCROW_THRESHOLD_V2).toBe(4);
    expect(names.map(n => KEY_INDEX_V2[n])).toEqual([0, 1, 2, 3, 4]);
  });
  it('exactly 6 of 31 subsets are valid (five 4-sets and the full set)', () => {
    expect(subsets().filter(valid)).toHaveLength(6);
  });
  it('the team (agent + verifierA + verifierB) alone is below the threshold', () => {
    expect(valid(TEAM)).toBe(false);
  });
  it('every valid subset contains a worker key: the team can only add a worker key through the worker (or its one pre-signed refund)', () => {
    for (const s of subsets().filter(valid)) expect(s.some(isWorker), s.join()).toBe(true);
  });
  it('every valid subset contains a verifier key: hirer + worker cannot move the wage without the verifier', () => {
    for (const s of subsets().filter(valid)) expect(s.some(isVerifier), s.join()).toBe(true);
    expect(valid([0, 1, 4])).toBe(false);
  });
  it('no single key and no pair of keys can move the wage (no set of 3 either)', () => {
    for (const s of subsets().filter(x => x.length <= 3)) expect(valid(s)).toBe(false);
  });
  it('release = worker + workerB + verifierA + verifierB; refund = agent + verifierA + verifierB + worker (pre-signed)', () => {
    expect(valid([1, 4, 2, 3])).toBe(true);
    expect(valid([0, 2, 3, 1])).toBe(true);
  });
});

describe('the worker-pre-signed refund', () => {
  const escrow = '4BRRe2fBw2gtDd496MBJ9Yi86KQG4FHX5UsC1NYm4ZVo29XKCq', agentAccount = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ', sponsor = '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE';
  const deadline = '2026-12-06T12:00:00.000Z';
  const p = presignedRefundParams({ escrow, agentAccount, micro: 100000n, sponsor, deadline, taskId: 'T-abc' });
  it('is fixed: nonce 1, 4 signatures, whole wage, the hirer, refund memo, long expiry', () => {
    expect(p).toMatchObject({ sender: escrow, recipient: agentAccount, micro: '100000', nonce: '1', numSignatures: 4, sponsor, memo: presignedRefundMemo('T-abc') });
    expect(p.expirySec).toBe(Date.parse(deadline) / 1000 + PRESIGNED_REFUND_VALID_DAYS_AFTER_DEADLINE * 86400);
  });
  it('is deterministic, so the worker can rebuild and check what it signs', async () => {
    const q = presignedRefundParams({ escrow, agentAccount, micro: '100000', sponsor, deadline: Date.parse(deadline), taskId: 'T-abc' });
    expect(await transferDigest(q)).toBe(await transferDigest(p));
  });
  it('the worker refuses anything that is not exactly the refund to the hirer', async () => {
    const d = await transferDigest(p);
    const exp = { escrow, agentAccount, micro: '100000', taskId: 'T-abc', sponsor };
    expect((await verifyPresignedRefund(p, d, exp)).ok).toBe(true);
    expect((await verifyPresignedRefund({ ...p, recipient: sponsor }, d, exp)).ok).toBe(false);
    expect((await verifyPresignedRefund({ ...p, micro: '1' }, d, exp)).ok).toBe(false);
    expect((await verifyPresignedRefund({ ...p, nonce: '2' }, d, exp)).ok).toBe(false);
    expect((await verifyPresignedRefund({ ...p, memo: 'x' }, d, exp)).ok).toBe(false);
    expect((await verifyPresignedRefund(p, '00'.repeat(32), exp)).ok).toBe(false);
  });
});

describe('structure check per version', () => {
  const k = { agent: 'a'.repeat(64), worker: 'b'.repeat(64), verifierA: 'c'.repeat(64), verifierB: 'd'.repeat(64) };
  it('v1 and v2 are told apart by the second worker key', () => {
    expect(custodyVersionOf(k as any)).toBe(1); expect(custodyVersionOf({ ...k, workerB: 'e'.repeat(64) })).toBe(2);
  });
  it('a v2 escrow must be 5 keys at threshold 4', () => {
    const exp = { ...k, workerB: 'e'.repeat(64) };
    const keys = { 0: k.agent, 1: k.worker, 2: k.verifierA, 3: k.verifierB, 4: exp.workerB };
    expect(escrowStructureMatches({ accountThreshold: 1, credentialThreshold: 4, keyIndexes: [0, 1, 2, 3, 4], keys }, exp).matchesDesign).toBe(true);
    expect(escrowStructureMatches({ accountThreshold: 1, credentialThreshold: 3, keyIndexes: [0, 1, 2, 3, 4], keys }, exp).matchesDesign).toBe(false);
    expect(escrowStructureMatches({ accountThreshold: 1, credentialThreshold: 3, keyIndexes: [0, 1, 2, 3], keys }, k).matchesDesign).toBe(true);
  });
});
