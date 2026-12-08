import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VerifierRefusal, type AttestRequest } from '@qhands/chain';
import { generateHybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, DevVerifier } from '../src/index.js';
import { ATTACK_CASES, HIRE_ATTACKS, KEY_GRID_ROW, OFFICIAL_BADGE_CHECK, hireCounts, hireRowPass, runAttack, type AttackChainPort } from '../src/demo/attack.js';
import { EvidenceStore } from '../src/demo/evidence.js';
import { FakeChain, fakeRegistry, ADDR, fakeVerifier } from './fake-chain.js';

const REG = 'RegistryWa11etxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';

/** Evidence fixtures in the shape of the real files: E14 (contract refusals) and custody v3 C7/C8 (release, then the replayed refund). */
function evidenceDir() {
  const dir = mkdtempSync(join(tmpdir(), 'hands-hire-ev-'));
  writeFileSync(join(dir, 'm1-run-2026-01-01T00-00-00Z.json'), JSON.stringify({ network: 'concordium-testnet', startedAt: 'x', probes: [
    { id: 'E14', title: 'contract refusals', claim: 'c', status: 'pass', detail: { checks: [{ name: 'post', pass: true, info: { id: '18' } }, { name: 'wrong residence', pass: true, info: 'WrongResidence' }, { name: 'self dealing', pass: true, info: 'SelfDealing' }] }, txs: [{ label: 'post task', hash: 'a'.repeat(64) }, { label: 'worker (US) accepts a DK task', hash: 'b'.repeat(64) }, { label: 'poster accepts', hash: 'c'.repeat(64) }] },
  ] }));
  writeFileSync(join(dir, 'custody-v3-2026-01-01T00-00-00Z.json'), JSON.stringify({ probes: [
    { id: 'C7', deployTx: 'd'.repeat(64), fundTx: 'e'.repeat(64), releaseTx: 'f'.repeat(64), pass: true },
    { id: 'C8', result: { outcome: 'refused_by_node', message: 'node_rejected INVALID_ARGUMENT RpcError [INVALID_ARGUMENT]: Duplicate nonce' }, pass: true },
  ] }));
  return dir;
}

function rig(o: { v3Spend?: (roles: string[]) => { outcome: 'rejected_by_node' | 'ACCEPTED'; message: string } } = {}) {
  const chain = new FakeChain();
  const core = fakeVerifier(chain).core;
  // verifier A refuses an arbiter refund that carries no dispute record before any other check (the verifier-side rule); everything else is the real core
  const verifier = Object.assign(Object.create(Object.getPrototypeOf(core)), core, {
    attest: async (req: AttestRequest & { disputeProof?: unknown }) => { if (req.reason === 'arbiter_refund' && !req.disputeProof) throw new VerifierRefusal('no_dispute_record', 'An arbiter refund needs the agent\'s signed rejection; the request carries none.'); return core.attest(req as never); },
  });
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier });
  const dir = evidenceDir(); const evidence = new EvidenceStore(dir);
  const spend = o.v3Spend ?? ((roles: string[]) => ({ outcome: 'rejected_by_node' as const, message: `node_rejected INVALID_ARGUMENT: Verification failed (${roles.length} of 4 keys)` }));
  const attack: AttackChainPort = {
    escrowAddress: async () => ADDR.escrows[0],
    attemptSpend: async (roles) => ({ outcome: 'rejected_by_node', message: `node_rejected INVALID_ARGUMENT: Verification failed (${roles.join('+')})` }),
    v3: { escrowAddress: async () => ADDR.escrows[0], spend: async (roles) => spend(roles), hirerKeyAbsent: async () => [], teamAlone: async () => { throw new Error('unused'); } },
  };
  const deps = { hands, chain: attack, evidence, evidenceDir: dir, readPayee: async () => ({ registryWallet: REG, cardPayTo: REG }) };
  const app = createApp(hands, { attackChain: attack, evidence, accountState: async () => ({ exists: true, ccdMicro: 0n, eudemoMicro: 0n, allowListed: true }) } as never);
  return { hands, deps, app };
}
const call = async (app: ReturnType<typeof createApp>, method: string, path: string) => {
  const res = await app.fetch(new Request('http://x' + path, { method }));
  return { status: res.status, json: (await res.json()) as any };
};

describe('/attack: 13 attacks on one hire', () => {
  it('has exactly 13 rows, each bound to an existing case, with a source and a badge-check column derived from what the badge endpoint reads', () => {
    expect(HIRE_ATTACKS).toHaveLength(13);
    expect(HIRE_ATTACKS.map(r => r.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    for (const r of HIRE_ATTACKS) {
      expect(ATTACK_CASES.some(c => c.id === r.caseId), r.id).toBe(true);
      expect(['contract', 'verifier', 'API', 'photo check', 'node']).toContain(r.source);
      expect(r.badgeCheck).toBe(OFFICIAL_BADGE_CHECK.reads.includes(r.surface) ? 'refuses' : 'lets it through');
    }
    // honest: only the no-badge row is also refused by the badge check alone
    expect(HIRE_ATTACKS.filter(r => r.badgeCheck === 'refuses').map(r => r.id)).toEqual(['no-badge-agent']);
    expect(KEY_GRID_ROW.label).toBe('key grid: refused by the node (Concordium\'s rule, not ours)');
    expect(KEY_GRID_ROW.caseIds.length).toBeGreaterThanOrEqual(40);
    expect(ATTACK_CASES.find(c => c.id === 'out-of-radius')!.title).toBe('Browser-reported location 5.6 km away (self-reported, not proof)');
  });

  it('every row answers with its expected refusal code, and nothing moves', async () => {
    const { deps } = rig();
    const expected: Record<string, string> = {
      'no-badge-agent': 'agent_badge_invalid', 'wallet-not-bound': 'payto_differs_from_card', 'wrong-residence': 'WrongResidence (-15)', 'self-dealing': 'SelfDealing (-16)',
      'wrong-nonce': 'wrong_nonce', 'old-photo': 'capture_before_nonce', 'duplicate-photo': 'duplicate_photo', 'edited-receipt': 'receipt_signature_invalid',
      'replayed-refund': 'Duplicate nonce', 'any-three-keys': 'rejected_by_node', 'recipient-drift': 'refund_recipient_mismatch', 'funder-refund-no-fund-tx': 'bad_transfer', 'dispute-refund-unsigned': 'no_dispute_record',
    };
    expect(Object.fromEntries(HIRE_ATTACKS.map(r => [r.id, r.expectCode]))).toEqual(expected);
    for (const r of HIRE_ATTACKS) {
      const res = await runAttack(r.caseId, deps as never);
      expect(res.code, `${r.id}: ${res.verdictText}`).toBe(r.expectCode);
      expect(res.pass, `${r.id}: ${JSON.stringify(res.checks ?? res.verdictText)}`).toBe(true);
      expect(res.movedFunds).toBe(false);
      expect(hireRowPass(r, res)).toBe(true);
    }
  });

  it('a deliberately wrong expected value turns the row red, and a node that accepted a 3-key set fails the row', async () => {
    const { deps } = rig();
    const r = HIRE_ATTACKS.find(x => x.id === 'wrong-nonce')!;
    const res = await runAttack(r.caseId, deps as never);
    expect(hireRowPass(r, res)).toBe(true);
    expect(hireRowPass({ ...r, expectCode: 'out_of_radius' }, res)).toBe(false);
    expect(hireRowPass(r, undefined)).toBe(false);
    const bad = rig({ v3Spend: roles => (roles.length === 3 ? { outcome: 'ACCEPTED', message: 'accepted' } : { outcome: 'rejected_by_node', message: 'node_rejected' }) });
    const three = await runAttack('v3-any-three', bad.deps as never);
    expect(three.pass).toBe(false); expect(three.movedFunds).toBe(true); expect(three.code).toBeUndefined();
    expect(hireRowPass(HIRE_ATTACKS.find(x => x.id === 'any-three-keys')!, three)).toBe(false);
  });

  it('the sandboxed checks run their control first: the honest variant is let through, so the refusal is for the attack and not a broken setup', async () => {
    const { deps } = rig();
    for (const id of ['duplicate-photo', 'recipient-drift', 'funder-refund-no-fund-tx']) {
      const res = await runAttack(id, deps as never);
      expect(res.checks![0]!.pass, `${id} control: ${res.checks![0]!.verdictText}`).toBe(true);
      expect(res.checks!.slice(1).every(c => c.pass), id).toBe(true);
    }
  });

  it('the counts the Home counter reads from /funnel/live match the row results', async () => {
    const { app, hands } = rig();
    const live = HIRE_ATTACKS.filter(r => ATTACK_CASES.find(c => c.id === r.caseId)!.kind === 'live check' && r.id !== 'wallet-not-bound'); // the registry row reads the live registry
    const results: any[] = [];
    for (const r of live) results.push((await call(app, 'POST', `/demo/attack/${r.caseId}`)).json);
    const fl = (await call(app, 'GET', '/funnel/live')).json;
    expect(fl.attacks.run).toBe(results.length);
    expect(fl.attacks.passed).toBe(results.filter(x => x.pass).length);
    expect(fl.attacks.movedFunds).toBe(results.filter(x => x.movedFunds).length);
    expect(fl.attacks.passed).toBe(live.length);
    const stored = hands.book.db.prepare('SELECT case_id, pass, moved FROM attack_runs').all() as { case_id: string; pass: number; moved: number }[];
    expect(hireCounts(stored)).toEqual({ rows: 13, liveRows: 10, recordedRows: 3, run: live.length, passed: live.length, movedFunds: 0 });
  });
});
