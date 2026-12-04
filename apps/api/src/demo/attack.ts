import { safeErr } from '@qhands/chain';
import { hybridSign, hybridVerifyDetailed, ReceiptSchema, pqKeyHash, type HybridEnvelope } from '@qhands/receipt';
import type { Hands } from '../service.js';
import { HandsError } from '../errors.js';
import { checkProof, type ProofMeta } from '../proofChecks.js';
import type { EvidenceStore } from './evidence.js';

export type EscrowRole = 'agent' | 'worker' | 'verifierA' | 'verifierB';
export const ROLES: EscrowRole[] = ['agent', 'worker', 'verifierA', 'verifierB'];
export interface SpendAttempt { outcome: 'rejected_by_node' | 'ACCEPTED' | 'local_error'; message: string; txHash?: string }
/** Node dry-run: build a transfer out of the attack escrow, sign it with exactly these keys, offer it to the node. A valid set would move 0.01 of a token the account does not hold. */
export interface AttackChainPort { escrowAddress(): Promise<string>; attemptSpend(roles: EscrowRole[], claimedSignatures?: number): Promise<SpendAttempt> }

const ROLE_NAME: Record<EscrowRole, string> = { agent: 'Agent', worker: 'Worker', verifierA: 'Verifier A', verifierB: 'Verifier B' };
export interface AttackCase { id: string; group: string; title: string; expect: string; kind: 'live check' | 'recorded tx'; roles?: EscrowRole[]; note?: string; evidenceProbe?: string }

const pairs = ROLES.flatMap((a, i) => ROLES.slice(i + 1).map(b => [a, b] as [EscrowRole, EscrowRole]));
export const ATTACK_CASES: AttackCase[] = [
  ...ROLES.map(r => ({ id: `single-${r}`, group: 'One key alone', title: `${ROLE_NAME[r]} key alone`, expect: 'Rejected by the node', kind: 'live check' as const, roles: [r], evidenceProbe: 'E2' })),
  ...pairs.map(([a, b]) => ({ id: `pair-${a}-${b}`, group: 'Any two keys', title: `${ROLE_NAME[a]} + ${ROLE_NAME[b]}`, expect: 'Rejected by the node', kind: 'live check' as const, roles: [a, b], evidenceProbe: 'E3' })),
  { id: 'agent-worker-no-verifier', group: 'The hole we closed', title: 'Agent + worker collude, no verifier', expect: 'Rejected by the node (in the earlier 2-of-3 design this moved funds)', kind: 'live check', roles: ['agent', 'worker'], evidenceProbe: 'E4' },
  { id: 'wrong-nonce', group: 'Refused before the chain', title: 'Wrong nonce word in the proof', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'out-of-radius', group: 'Refused before the chain', title: 'Photo taken 5.6 km from the place', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'stale-capture', group: 'Refused before the chain', title: 'Old photo, taken before the nonce was issued', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'invalid-agent-badge', group: 'Agent gate', title: 'Agent token with no valid badge (999999)', expect: 'HTTP 403 from POST /tasks, nothing stored', kind: 'live check', note: 'Reads the real CIS-8004 registry <12802,0>.', evidenceProbe: 'E9' },
  { id: 'tampered-receipt', group: 'Receipts', title: 'Receipt with the amount edited after signing', expect: 'Hybrid verification fails', kind: 'live check', evidenceProbe: 'E7' },
  { id: 'three-keys-one-verifier', group: 'Honest design finding', title: 'Agent + worker + ONE verifier key', expect: 'Accepted at protocol level (service policy requires both verifiers)', kind: 'recorded tx', note: 'Not a defence: this documents what the chain alone does NOT enforce.', evidenceProbe: 'E4b' },
  { id: 'release-correct-set', group: 'The positive path', title: 'Verifier A + B + worker release the wage', expect: 'Accepted, worker holds 0 CCD', kind: 'recorded tx', evidenceProbe: 'E5' },
];

export interface AttackResult {
  case: string; title: string; kind: AttackCase['kind']; pass: boolean; verdict: string; verdictText: string; simulated: boolean; movedFunds: boolean;
  checks?: { label: string; verdictText: string; pass: boolean }[]; ms: number; source: string;
  evidence: { file: string | null; probe?: string; status?: string; checks?: string; txs: { label: string; hash: string; explorer: string }[] };
}

export interface AttackDeps { hands: Hands; chain?: AttackChainPort; evidence: EvidenceStore; now?: () => Date }

const clean = (m: string) => m.replace(/\s+/g, ' ').slice(0, 240);

export async function runAttack(id: string, d: AttackDeps): Promise<AttackResult> {
  const c = ATTACK_CASES.find(x => x.id === id);
  if (!c) throw new HandsError('unknown_case', 404, 'No such attack case.');
  const t0 = Date.now();
  const ev = d.evidence.forProbe(c.evidenceProbe);
  const base = { case: c.id, title: c.title, kind: c.kind, evidence: ev };
  const done = (r: Omit<AttackResult, 'case' | 'title' | 'kind' | 'evidence' | 'ms'>): AttackResult => ({ ...base, ms: Date.now() - t0, ...r });

  if (c.kind === 'recorded tx') {
    const txs = ev.txs;
    return done({ pass: txs.length > 0, verdict: 'recorded', verdictText: txs.length ? `Recorded on testnet, not re-run: ${txs.map(t => t.hash.slice(0, 10) + '…').join(', ')}.` : 'No recorded transaction found in the evidence file.', simulated: false, movedFunds: false, source: 'evidence file' });
  }

  if (c.roles) {
    if (!d.chain) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no node dry-run port wired.', simulated: true, movedFunds: false, source: 'node dry-run' });
    const honest = await d.chain.attemptSpend(c.roles);
    const claim3 = await d.chain.attemptSpend(c.roles, 3);
    const label = c.roles.map(r => ROLE_NAME[r]).join(' + ');
    const checks = [
      { label: `${label}, honest header (${c.roles.length} signature${c.roles.length > 1 ? 's' : ''})`, verdictText: clean(honest.message), pass: honest.outcome === 'rejected_by_node' },
      { label: `${label}, header claims 3 signatures`, verdictText: clean(claim3.message), pass: claim3.outcome !== 'ACCEPTED' },
    ];
    const accepted = honest.outcome === 'ACCEPTED' || claim3.outcome === 'ACCEPTED';
    return done({
      pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : honest.outcome === 'rejected_by_node' ? 'rejected by node' : honest.outcome,
      verdictText: clean(honest.message), checks, simulated: true, movedFunds: accepted, source: `node dry-run on attack escrow ${await d.chain.escrowAddress()}`,
    });
  }

  if (c.id === 'wrong-nonce' || c.id === 'out-of-radius' || c.id === 'stale-capture') {
    const now = (d.now ?? (() => new Date()))();
    const issued = new Date(now.getTime() - 10 * 60_000);
    const task = { nonceWord: 'amber-falcon-4821', nonceIssuedAt: issued.toISOString(), deadline: new Date(now.getTime() + 3600_000).toISOString(), lat: 55.6761, lon: 12.5683, radiusM: 300, minDwellSeconds: d.hands.cfg.minDwellSeconds, nonceMaxAgeSeconds: d.hands.cfg.nonceMaxAgeSeconds };
    const good: ProofMeta = { nonceWord: task.nonceWord, capturedAt: new Date(now.getTime() - 60_000).toISOString(), lat: 55.6762, lon: 12.5683, dwellSeconds: 60 };
    const bad: ProofMeta = c.id === 'wrong-nonce' ? { ...good, nonceWord: 'amber-falcon-0000' }
      : c.id === 'out-of-radius' ? { ...good, lat: 55.7261 }
      : { ...good, capturedAt: new Date(issued.getTime() - 3 * 3600_000).toISOString() };
    const control = checkProof(task, good, now), v = checkProof(task, bad, now);
    const verdictText = v.ok ? 'ACCEPTED (unexpected)' : `${v.code}: ${v.message}`;
    return done({
      pass: control.ok && !v.ok, verdict: v.ok ? 'accepted' : 'refused', verdictText,
      checks: [{ label: 'control: an honest proof for the same task', verdictText: control.ok ? `accepted (${Math.round(control.distanceM)} m from the place)` : `${control.code}: ${control.message}`, pass: control.ok }, { label: c.title, verdictText, pass: !v.ok }],
      simulated: true, movedFunds: false, source: 'checkProof(), the function POST /tasks/:id/proof runs, on a synthetic task. chainTxSent: false.',
    });
  }

  if (c.id === 'invalid-agent-badge') {
    try {
      await d.hands.createTask({
        agentToken: '999999', agentAccount: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE', agentPublicKey: '0'.repeat(64), agentKemPublicKey: '0'.repeat(64),
        question: 'Attack case: is this agent allowed to post?', place: { lat: 55.6761, lon: 12.5683, label: 'attack case' }, radiusM: 300, wageMicro: '1000000',
        deadline: new Date((d.now ?? (() => new Date()))().getTime() + 2 * 3600_000).toISOString(),
      });
      return done({ pass: false, verdict: 'accepted', verdictText: 'POST /tasks accepted an unregistered agent token (unexpected).', simulated: true, movedFunds: false, source: 'Hands.createTask() against the live registry' });
    } catch (e) {
      if (e instanceof HandsError) {
        const ok = e.httpStatus === 403;
        return done({ pass: ok, verdict: `HTTP ${e.httpStatus} ${e.code}`, verdictText: `HTTP ${e.httpStatus} ${e.code}: ${e.message}${ok ? '' : ' (the registry could not be read; retry. This is not a pass.)'}`, simulated: true, movedFunds: false, source: 'Hands.createTask() against the live registry <12802,0>; throws before anything is stored' });
      }
      return done({ pass: false, verdict: 'error', verdictText: safeErr(e), simulated: true, movedFunds: false, source: 'Hands.createTask()' });
    }
  }

  if (c.id === 'tampered-receipt') {
    const stored = d.hands.book.listTasks().reverse().find(t => t.receiptJson);
    const env: HybridEnvelope<Record<string, unknown>> = stored?.receiptJson
      ? JSON.parse(stored.receiptJson)
      : hybridSign(ReceiptSchema.parse({
        v: 1, type: 'hands-receipt', network: 'concordium-testnet', taskId: 'T-sample', agentToken: '7002', agentAccount: 'a', workerAccount: 'w', escrowAccount: 'e', asset: 'EUDemo', amountMicro: '1000000', decimals: 6,
        nonceWord: 'sample', proofPlaintextSha256: null, proofCiphertextSha256: null, fundTx: 'a'.repeat(64), releaseTx: 'b'.repeat(64), releaseKeyIndexes: [1, 2, 3], verdict: 'approved', decidedAt: new Date().toISOString(), signerPqKeyHash: pqKeyHash(d.hands.keys.mldsa65.publicKey),
      }), d.hands.keys) as HybridEnvelope<Record<string, unknown>>;
    const pin = { mldsa65PkSha256: pqKeyHash(d.hands.keys.mldsa65.publicKey) };
    const ok = hybridVerifyDetailed(env, pin);
    const tampered = { ...env, receipt: { ...env.receipt, amountMicro: '9000000' } };
    const bad = hybridVerifyDetailed(tampered, pin);
    const verdictText = `Ed25519 ${bad.ed25519 ? 'valid' : 'INVALID'}, ML-DSA-65 ${bad.mldsa65 ? 'valid' : 'INVALID'}: ${bad.reason ?? 'verified (unexpected)'}`;
    return done({
      pass: ok.ok && !bad.ok, verdict: bad.ok ? 'verifies (unexpected)' : 'verify fails', verdictText,
      checks: [{ label: `control: the real receipt${stored ? ` of ${stored.id}` : ' (sample, signed now)'}`, verdictText: ok.ok ? 'Ed25519 valid, ML-DSA-65 valid' : String(ok.reason), pass: ok.ok }, { label: 'amountMicro edited 1000000 -> 9000000 after signing', verdictText, pass: !bad.ok }],
      simulated: true, movedFunds: false, source: 'hybridVerifyDetailed() with the pinned service key',
    });
  }
  throw new HandsError('unknown_case', 404, 'No such attack case.');
}
