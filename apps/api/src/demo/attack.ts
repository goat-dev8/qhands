import { safeErr, checkPayee, readAgent, fetchCard } from '@qhands/chain';
import { hybridSign, hybridVerifyDetailed, ReceiptSchema, pqKeyHash, type HybridEnvelope } from '@qhands/receipt';
import type { Hands } from '../service.js';
import { HandsError } from '../errors.js';
import { checkProof, type ProofMeta } from '../proofChecks.js';
import type { EvidenceStore } from './evidence.js';

export type EscrowRole = 'agent' | 'worker' | 'verifierA' | 'verifierB';
export const ROLES: EscrowRole[] = ['agent', 'worker', 'verifierA', 'verifierB'];
/** rejected_by_node: the node refused the transaction; node_unavailable: the node did not answer (timeout, transient error), so nothing was checked */
export interface SpendAttempt { outcome: 'rejected_by_node' | 'ACCEPTED' | 'node_unavailable' | 'local_error'; message: string; txHash?: string }
/** Node dry-run: build a transfer out of the attack escrow, sign it with exactly these keys, offer it to the node. A valid set would move 0.01 of a token the account does not hold. */
export interface AttackChainPort { escrowAddress(): Promise<string>; attemptSpend(roles: EscrowRole[], claimedSignatures?: number): Promise<SpendAttempt>; v2?: AttackChainPortV2; v3?: AttackChainPortV3 }
/** Custody v2 node dry-runs on a 5-key, threshold-4 attack escrow. */
export type EscrowRoleV2 = EscrowRole | 'workerB';
export const ROLES_V2: EscrowRoleV2[] = ['agent', 'worker', 'verifierA', 'verifierB', 'workerB'];
export interface AttackChainPortV2 { escrowAddress(): Promise<string>; available?(): Promise<boolean>; /** a dry run signed by exactly these keys (key indexes 0 to 4); a header may claim more signatures than it carries */ spend?(roles: EscrowRoleV2[], claimedSignatures?: number): Promise<SpendAttempt>; teamRelease(claimedSignatures?: number): Promise<SpendAttempt>; redirectedRefund(): Promise<SpendAttempt & { viaService?: SpendAttempt }> }

/** Custody v3 node dry-runs on a 4-key, threshold-4 attack escrow with NO hirer key. */
export type EscrowRoleV3 = 'worker' | 'workerB' | 'verifierA' | 'verifierB';
export const ROLES_V3: EscrowRoleV3[] = ['worker', 'workerB', 'verifierA', 'verifierB'];
export interface AttackChainPortV3 {
  escrowAddress(): Promise<string>; available?(): Promise<boolean>;
  /** a dry run signed by exactly these keys (key indexes 0 to 3); a header may claim more signatures than it carries */
  spend(roles: EscrowRoleV3[], claimedSignatures?: number): Promise<SpendAttempt>;
  /** the old E4b set (a hirer key replacing one escrow key, or added as a fifth key): the account has no hirer key, so each variant is refused */
  hirerKeyAbsent(): Promise<{ label: string; result: SpendAttempt }[]>;
  /** the team (verifier A + B) with the two worker pre-signatures of the fixed refund: bare, redirected (service path and raw), another amount, only one pre-signature */
  teamAlone(): Promise<{ withoutPresignatures: SpendAttempt; redirectedViaService: SpendAttempt; redirectedRaw: SpendAttempt; otherAmountRaw: SpendAttempt; onlyOnePresignature: SpendAttempt }>;
}

const ROLE_NAME: Record<EscrowRoleV3 | EscrowRoleV2, string> = { agent: 'Agent', worker: 'Worker', verifierA: 'Verifier A', verifierB: 'Verifier B', workerB: 'Worker B' };

/**
 * How a case runs, read from the code paths in runAttack below:
 * - network: a signed transaction is offered to the Concordium node (a dry run; the node refuses it before broadcast, so no funds move).
 * - local: API code on a synthetic input (checkProof, hybrid receipt verification, checkPayee), or a read of the registry only. No transaction is built or sent.
 * - recorded: a real transaction from an earlier run (evidence file). Linked, not re-run.
 */
export type Mechanism = 'network' | 'local' | 'recorded';
const LOCAL_CASES = new Set(['wrong-nonce', 'out-of-radius', 'stale-capture', 'invalid-agent-badge', 'payee-not-registry-wallet', 'tampered-receipt']);
export const mechanismOf = (c: { id: string; kind: AttackCase['kind'] }): Mechanism => c.kind === 'recorded tx' ? 'recorded' : LOCAL_CASES.has(c.id) ? 'local' : 'network';

export interface AttackCase { id: string; group: string; title: string; expect: string; kind: 'live check' | 'recorded tx'; mechanism: Mechanism; roles?: EscrowRole[]; rolesV2?: EscrowRoleV2[]; rolesV3?: EscrowRoleV3[]; note?: string; evidenceProbe?: string }

const pairs = ROLES.flatMap((a, i) => ROLES.slice(i + 1).map(b => [a, b] as [EscrowRole, EscrowRole]));
const pairsV2 = ROLES_V2.flatMap((a, i) => ROLES_V2.slice(i + 1).map(b => [a, b] as [EscrowRoleV2, EscrowRoleV2]));
const subsetsV3 = (() => { const out: EscrowRoleV3[][] = []; for (let m = 1; m < 15; m++) out.push(ROLES_V3.filter((_, i) => m & (1 << i))); return out; })();
const V3G = 'Any 1, 2 or 3 of the 4 keys (custody v3 escrow: worker, worker B, verifier A, verifier B, threshold 4, no hirer key)';
const CASES: Omit<AttackCase, 'mechanism'>[] = [
  // custody v3 first: new tasks use the 4-key escrow, threshold 4, with no hirer key
  ...subsetsV3.map(r => ({ id: `v3-${r.join('-')}`, group: V3G, title: r.length === 1 ? `${ROLE_NAME[r[0]]} key alone` : r.map(x => ROLE_NAME[x]).join(' + '), expect: 'Rejected by the node', kind: 'live check' as const, rolesV3: r, evidenceProbe: 'C3' })),
  { id: 'v3-no-hirer-key', group: 'Custody v3 escrow (4 keys, threshold 4, no hirer key)', title: 'The old E4b set (hirer key + both worker keys + one verifier key) tries to pay out', expect: 'Rejected by the node: the hirer key is not on the account, so that set cannot exist', kind: 'live check', note: 'Node dry run on a dedicated v3 attack escrow that holds nothing. A hirer stand-in key is put into each possible slot.', evidenceProbe: 'C4' },
  { id: 'v3-team-keys-release', group: 'Custody v3 escrow (4 keys, threshold 4, no hirer key)', title: 'The team alone (verifier A + verifier B) tries to pay out', expect: 'Rejected by the node: 2 of 4 keys, threshold 4', kind: 'live check', note: 'Node dry run on a dedicated v3 attack escrow that holds nothing.', evidenceProbe: 'C5' },
  { id: 'v3-redirected-refund', group: 'Custody v3 escrow (4 keys, threshold 4, no hirer key)', title: 'The team sends the two worker-pre-signed refund signatures to its own account, or changes the amount', expect: 'Refused by the QHands signer and rejected by the node: the pre-signatures cover only the refund of the whole wage to the hirer', kind: 'live check', note: 'Node dry run on a dedicated v3 attack escrow that holds nothing.', evidenceProbe: 'C5' },
  { id: 'v3-refund-lands', group: 'Custody v3 recorded on chain', title: 'The pre-signed no-show refund (2 worker pre-signatures + verifier A + verifier B, no hirer key) is accepted', expect: 'Accepted: the wage went back to the hirer', kind: 'recorded tx', note: 'Recorded finalized transactions from evidence/custody-v3-*.json (probe C6). Linked, not re-run.', evidenceProbe: 'C6' },
  { id: 'v3-release-set', group: 'Custody v3 recorded on chain', title: 'Worker + worker B + verifier A + verifier B release the wage to the worker', expect: 'Accepted: signer set 0, 1, 2, 3', kind: 'recorded tx', note: 'Recorded finalized transactions from evidence/custody-v3-*.json (probe C7). Linked, not re-run.', evidenceProbe: 'C7' },
  { id: 'v3-refund-dead-after-release', group: 'Custody v3 recorded on chain', title: 'After a release, the stored pre-signed refund is replayed', expect: 'Rejected by the node: escrow nonce 1 is already used', kind: 'recorded tx', note: 'Recorded in evidence/custody-v3-*.json (probe C8); the node refusal is stored there, so this case links the release it follows.', evidenceProbe: 'C7' },
  // custody v2: tasks created before v3
  ...ROLES_V2.map(r => ({ id: `v2-single-${r}`, group: 'One key alone (custody v2 escrow: 5 keys, threshold 4)', title: `${ROLE_NAME[r]} key alone`, expect: 'Rejected by the node', kind: 'live check' as const, rolesV2: [r] })),
  ...pairsV2.map(([a, b]) => ({ id: `v2-pair-${a}-${b}`, group: 'Any two keys (custody v2 escrow: 5 keys, threshold 4)', title: `${ROLE_NAME[a]} + ${ROLE_NAME[b]}`, expect: 'Rejected by the node', kind: 'live check' as const, rolesV2: [a, b] })),
  ...ROLES.map(r => ({ id: `single-${r}`, group: 'One key alone (custody v1 escrow: 4 keys, threshold 3)', title: `${ROLE_NAME[r]} key alone`, expect: 'Rejected by the node', kind: 'live check' as const, roles: [r], evidenceProbe: 'E2' })),
  ...pairs.map(([a, b]) => ({ id: `pair-${a}-${b}`, group: 'Any two keys (custody v1 escrow: 4 keys, threshold 3)', title: `${ROLE_NAME[a]} + ${ROLE_NAME[b]}`, expect: 'Rejected by the node', kind: 'live check' as const, roles: [a, b], evidenceProbe: 'E3' })),
  { id: 'agent-worker-no-verifier', group: 'The hole we closed (custody v1 escrow)', title: 'Agent + worker collude, no verifier', expect: 'Rejected by the node (in the earlier 2-of-3 design this moved funds)', kind: 'live check', roles: ['agent', 'worker'], evidenceProbe: 'E4' },
  { id: 'v2-team-keys-release', group: 'Custody v2 escrow (5 keys, threshold 4)', title: 'The team alone (agent + verifier A + verifier B) tries to pay out', expect: 'Rejected by the node: 3 of 5 keys, threshold 4', kind: 'live check', note: 'Node dry-run on a dedicated v2 attack escrow that holds nothing.' },
  { id: 'v2-redirected-refund', group: 'Custody v2 escrow (5 keys, threshold 4)', title: 'The team sends the worker-pre-signed refund to its own account', expect: 'Refused by the QHands signer and rejected by the node: the pre-signature covers only the refund to the hirer', kind: 'live check', note: 'Node dry-run on a dedicated v2 attack escrow that holds nothing.' },
  { id: 'wrong-nonce', group: 'Refused before the chain', title: 'Wrong nonce word in the proof', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'out-of-radius', group: 'Refused before the chain', title: 'Photo taken 5.6 km from the place', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'stale-capture', group: 'Refused before the chain', title: 'Old photo, taken before the nonce was issued', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'invalid-agent-badge', group: 'Agent gate', title: 'Agent token with no valid badge (999999)', expect: 'HTTP 403 from POST /tasks, nothing stored', kind: 'live check', note: 'Reads the real CIS-8004 registry <12802,0>.', evidenceProbe: 'E9' },
  { id: 'payee-not-registry-wallet', group: 'Agent pays agent', title: 'Pay a worker agent at a wallet the registry does not bind to it', expect: 'Refused before any payment: hire_agent pays only the registry payment wallet', kind: 'live check', note: 'Reads agent 1722 from the CIS-8004 registry and its card, then runs the same check hire_agent runs.' },
  { id: 'wrong-residence', group: 'The contract refuses (recorded on chain)', title: 'Worker verified as resident in US accepts a task for DK', expect: 'Rejected by the contract: WrongResidence (-15)', kind: 'recorded tx', note: 'Recorded finalized transactions from probe E14; the last two listed are the rejected accept calls.', evidenceProbe: 'E14' },
  { id: 'self-dealing', group: 'The contract refuses (recorded on chain)', title: 'The account that posted a task accepts it itself', expect: 'Rejected by the contract: SelfDealing (-16)', kind: 'recorded tx', note: 'Recorded finalized transactions from probe E14.', evidenceProbe: 'E14' },
  { id: 'tampered-receipt', group: 'Receipts', title: 'Receipt with the amount edited after signing', expect: 'Hybrid verification fails', kind: 'live check', evidenceProbe: 'E7' },
  { id: 'three-keys-one-verifier', group: 'Honest design finding', title: 'Agent + worker + ONE verifier key', expect: 'Accepted at protocol level (service policy requires both verifiers)', kind: 'recorded tx', note: 'Not a defence: this documents what the chain alone does NOT enforce.', evidenceProbe: 'E4b' },
  { id: 'release-correct-set', group: 'The positive path', title: 'Verifier A + B + worker release the wage', expect: 'Accepted, worker holds 0 CCD', kind: 'recorded tx', evidenceProbe: 'E5' },
];
export const ATTACK_CASES: AttackCase[] = CASES.map(c => ({ ...c, mechanism: mechanismOf(c) }));

export interface AttackResult {
  case: string; title: string; kind: AttackCase['kind']; mechanism: Mechanism; pass: boolean; verdict: string; verdictText: string;
  /** true for every live check: a dry run, no funds can move. false for recorded transactions. */
  dryRun: boolean; movedFunds: boolean;
  checks?: { label: string; verdictText: string; pass: boolean }[]; ms: number;
  /** when this result was produced (server clock, ISO) */
  at: string; source: string;
  evidence: { file: string | null; probe?: string; status?: string; checks?: string; txs: { label: string; hash: string; explorer: string }[] };
}

export interface AttackDeps { hands: Hands; chain?: AttackChainPort; evidence: EvidenceStore; now?: () => Date }

const clean = (m: string) => m.replace(/\s+/g, ' ').slice(0, 240);
/** The node did not answer: the check is not run, and it is never counted as a refusal. */
const unanswered = (m: string) => `The node did not answer (${clean(m)}). Not checked: this is not a pass.`;

export async function runAttack(id: string, d: AttackDeps): Promise<AttackResult> {
  const c = ATTACK_CASES.find(x => x.id === id);
  if (!c) throw new HandsError('unknown_case', 404, 'No such attack case.');
  const clock = d.now ?? (() => new Date());
  const t0 = Date.now();
  const ev = c.id.startsWith('v3-') && c.kind === 'recorded tx' ? d.evidence.forCustodyV3(c.evidenceProbe) : d.evidence.forProbe(c.evidenceProbe);
  const base = { case: c.id, title: c.title, kind: c.kind, mechanism: c.mechanism, evidence: ev, dryRun: c.kind === 'live check' };
  const done = (r: Omit<AttackResult, 'case' | 'title' | 'kind' | 'mechanism' | 'evidence' | 'dryRun' | 'ms' | 'at'>): AttackResult => ({ ...base, ms: Date.now() - t0, at: clock().toISOString(), ...r });

  if (c.kind === 'recorded tx') {
    const txs = ev.txs;
    return done({ pass: txs.length > 0, verdict: 'recorded', verdictText: txs.length ? `Recorded on testnet, not re-run: ${txs.map(t => t.hash.slice(0, 10) + '…').join(', ')}.` : 'No recorded transaction found in the evidence file.', movedFunds: false, source: 'evidence file' });
  }

  if (c.rolesV3) {
    const v3 = d.chain?.v3;
    if (!v3) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no custody v3 node dry-run port wired.', movedFunds: false, source: 'node dry-run' });
    if (v3.available && !(await v3.available())) return done({ pass: false, verdict: 'unavailable', verdictText: 'The custody v3 attack escrow is not provisioned on this API host yet. Not a pass.', movedFunds: false, source: 'node dry-run' });
    const honest = await v3.spend(c.rolesV3), claim4 = await v3.spend(c.rolesV3, 4);
    const label = c.rolesV3.map(r => ROLE_NAME[r]).join(' + ');
    const checks = [
      { label: `${label}, honest header (${c.rolesV3.length} signature${c.rolesV3.length > 1 ? 's' : ''})`, verdictText: clean(honest.message), pass: honest.outcome === 'rejected_by_node' },
      { label: `${label}, header claims 4 signatures`, verdictText: clean(claim4.message), pass: claim4.outcome !== 'ACCEPTED' && claim4.outcome !== 'node_unavailable' },
    ];
    const accepted = honest.outcome === 'ACCEPTED' || claim4.outcome === 'ACCEPTED';
    const unavailable = honest.outcome === 'node_unavailable' || claim4.outcome === 'node_unavailable';
    return done({ pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : honest.outcome === 'rejected_by_node' ? 'rejected by node' : honest.outcome, verdictText: unavailable ? unanswered(honest.message) : clean(honest.message), checks, movedFunds: accepted, source: `node dry-run on custody v3 attack escrow ${await v3.escrowAddress()} (4 keys, threshold 4, no hirer key, holds nothing)` });
  }

  if (c.id === 'v3-no-hirer-key' || c.id === 'v3-team-keys-release' || c.id === 'v3-redirected-refund') {
    const v3 = d.chain?.v3;
    if (!v3) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no custody v3 node dry-run port wired.', movedFunds: false, source: 'node dry-run' });
    if (v3.available && !(await v3.available())) return done({ pass: false, verdict: 'unavailable', verdictText: 'The custody v3 attack escrow is not provisioned on this API host yet. Not a pass.', movedFunds: false, source: 'node dry-run' });
    const src = `node dry-run on custody v3 attack escrow ${await v3.escrowAddress()} (4 keys, threshold 4, no hirer key, holds nothing)`;
    const rejected = (r: SpendAttempt) => r.outcome === 'rejected_by_node';
    const wrap = (checks: { label: string; verdictText: string; pass: boolean }[], all: SpendAttempt[]) => {
      const accepted = all.some(r => r.outcome === 'ACCEPTED'), unavailable = all.some(r => r.outcome === 'node_unavailable');
      return done({ pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : all.every(rejected) ? 'rejected by node' : 'refused', verdictText: unavailable ? unanswered(all.find(r => r.outcome === 'node_unavailable')!.message) : clean(all[0].message), checks, movedFunds: accepted, source: src });
    };
    if (c.id === 'v3-no-hirer-key') {
      const rs = await v3.hirerKeyAbsent();
      return wrap(rs.map(x => ({ label: x.label, verdictText: clean(x.result.message), pass: rejected(x.result) })), rs.map(x => x.result));
    }
    if (c.id === 'v3-team-keys-release') {
      const honest = await v3.spend(['verifierA', 'verifierB']), claim4 = await v3.spend(['verifierA', 'verifierB'], 4);
      return wrap([
        { label: 'verifier A + verifier B, honest header (2 signatures)', verdictText: clean(honest.message), pass: rejected(honest) },
        { label: 'same two keys, header claims 4 signatures', verdictText: clean(claim4.message), pass: claim4.outcome !== 'ACCEPTED' && claim4.outcome !== 'node_unavailable' },
      ], [honest, claim4]);
    }
    const r = await v3.teamAlone();
    return wrap([
      { label: 'through the QHands signer: a worker pre-signature is only released for the refund digest', verdictText: clean(r.redirectedViaService.message), pass: r.redirectedViaService.outcome === 'local_error' && /digest mismatch/.test(r.redirectedViaService.message) },
      { label: 'both raw pre-signatures pasted onto the redirected transfer, signed by verifier A + verifier B', verdictText: clean(r.redirectedRaw.message), pass: rejected(r.redirectedRaw) },
      { label: 'both raw pre-signatures pasted onto a transfer of another amount', verdictText: clean(r.otherAmountRaw.message), pass: rejected(r.otherAmountRaw) },
      { label: 'only one of the two pre-signatures, with verifier A + verifier B (3 keys of 4)', verdictText: clean(r.onlyOnePresignature.message), pass: rejected(r.onlyOnePresignature) },
      { label: 'verifier A + verifier B without any pre-signature (2 keys of 4)', verdictText: clean(r.withoutPresignatures.message), pass: rejected(r.withoutPresignatures) },
    ], [r.redirectedRaw, r.otherAmountRaw, r.onlyOnePresignature, r.withoutPresignatures, r.redirectedViaService]);
  }

  if (c.roles) {
    if (!d.chain) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no node dry-run port wired.', movedFunds: false, source: 'node dry-run' });
    const honest = await d.chain.attemptSpend(c.roles);
    const claim3 = await d.chain.attemptSpend(c.roles, 3);
    const label = c.roles.map(r => ROLE_NAME[r]).join(' + ');
    const checks = [
      { label: `${label}, honest header (${c.roles.length} signature${c.roles.length > 1 ? 's' : ''})`, verdictText: clean(honest.message), pass: honest.outcome === 'rejected_by_node' },
      { label: `${label}, header claims 3 signatures`, verdictText: clean(claim3.message), pass: claim3.outcome !== 'ACCEPTED' && claim3.outcome !== 'node_unavailable' },
    ];
    const accepted = honest.outcome === 'ACCEPTED' || claim3.outcome === 'ACCEPTED';
    const unavailable = honest.outcome === 'node_unavailable' || claim3.outcome === 'node_unavailable';
    return done({
      pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : honest.outcome === 'rejected_by_node' ? 'rejected by node' : honest.outcome,
      verdictText: unavailable ? unanswered(honest.message) : clean(honest.message), checks, movedFunds: accepted, source: `node dry-run on attack escrow ${await d.chain.escrowAddress()}`,
    });
  }

  if (c.rolesV2) {
    const v2 = d.chain?.v2;
    if (!v2?.spend) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no custody v2 node dry-run port wired.', movedFunds: false, source: 'node dry-run' });
    if (v2.available && !(await v2.available())) return done({ pass: false, verdict: 'unavailable', verdictText: 'The custody v2 attack escrow is not provisioned on this API host yet. Not a pass.', movedFunds: false, source: 'node dry-run' });
    const honest = await v2.spend(c.rolesV2), claim4 = await v2.spend(c.rolesV2, 4);
    const label = c.rolesV2.map(r => ROLE_NAME[r]).join(' + ');
    const checks = [
      { label: `${label}, honest header (${c.rolesV2.length} signature${c.rolesV2.length > 1 ? 's' : ''})`, verdictText: clean(honest.message), pass: honest.outcome === 'rejected_by_node' },
      { label: `${label}, header claims 4 signatures`, verdictText: clean(claim4.message), pass: claim4.outcome !== 'ACCEPTED' && claim4.outcome !== 'node_unavailable' },
    ];
    const accepted = honest.outcome === 'ACCEPTED' || claim4.outcome === 'ACCEPTED';
    const unavailable = honest.outcome === 'node_unavailable' || claim4.outcome === 'node_unavailable';
    return done({ pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : honest.outcome === 'rejected_by_node' ? 'rejected by node' : honest.outcome, verdictText: unavailable ? unanswered(honest.message) : clean(honest.message), checks, movedFunds: accepted, source: `node dry-run on custody v2 attack escrow ${await v2.escrowAddress()} (5 keys, threshold 4, holds nothing)` });
  }

  if (c.id === 'v2-team-keys-release' || c.id === 'v2-redirected-refund') {
    const v2 = d.chain?.v2;
    if (!v2) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no custody v2 node dry-run port wired.', movedFunds: false, source: 'node dry-run' });
    if (v2.available && !(await v2.available())) return done({ pass: false, verdict: 'unavailable', verdictText: 'The custody v2 attack escrow is not provisioned on this API host yet (it holds nothing; it has to be created where the identity secrets are). Not a pass.', movedFunds: false, source: 'node dry-run' });
    const src = `node dry-run on custody v2 attack escrow ${await v2.escrowAddress()} (5 keys, threshold 4, holds nothing)`;
    if (c.id === 'v2-team-keys-release') {
      const honest = await v2.teamRelease(), claim4 = await v2.teamRelease(4);
      const checks = [
        { label: 'agent + verifier A + verifier B, honest header (3 signatures)', verdictText: clean(honest.message), pass: honest.outcome === 'rejected_by_node' },
        { label: 'same three keys, header claims 4 signatures', verdictText: clean(claim4.message), pass: claim4.outcome !== 'ACCEPTED' && claim4.outcome !== 'node_unavailable' },
      ];
      const accepted = honest.outcome === 'ACCEPTED' || claim4.outcome === 'ACCEPTED';
      const unavailable = honest.outcome === 'node_unavailable' || claim4.outcome === 'node_unavailable';
      return done({ pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : honest.outcome === 'rejected_by_node' ? 'rejected by node' : honest.outcome, verdictText: unavailable ? unanswered(honest.message) : clean(honest.message), checks, movedFunds: accepted, source: src });
    }
    const r = await v2.redirectedRefund();
    const checks = [
      ...(r.viaService ? [{ label: 'through the QHands signer: the worker pre-signature is only released for the refund digest', verdictText: clean(r.viaService.message), pass: r.viaService.outcome === 'local_error' && /digest mismatch/.test(r.viaService.message) }] : []),
      { label: 'raw pre-signature pasted onto the redirected transfer, signed by agent + verifier A + verifier B', verdictText: clean(r.message), pass: r.outcome === 'rejected_by_node' },
    ];
    const accepted = r.outcome === 'ACCEPTED' || r.viaService?.outcome === 'ACCEPTED';
    const unavailable = r.outcome === 'node_unavailable';
    return done({ pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : r.outcome === 'rejected_by_node' ? 'rejected by node' : r.outcome, verdictText: unavailable ? unanswered(r.message) : clean(r.message), checks, movedFunds: accepted, source: src });
  }

  if (c.id === 'wrong-nonce' || c.id === 'out-of-radius' || c.id === 'stale-capture') {
    const now = clock();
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
      movedFunds: false, source: 'checkProof(), the function POST /tasks/:id/proof runs, on a synthetic task. No transaction built or sent.',
    });
  }

  if (c.id === 'invalid-agent-badge') {
    try {
      await d.hands.createTask({
        agentToken: '999999', agentAccount: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE', agentPublicKey: '0'.repeat(64), agentKemPublicKey: '0'.repeat(64),
        question: 'Attack case: is this agent allowed to post?', place: { lat: 55.6761, lon: 12.5683, label: 'attack case' }, radiusM: 300, wageMicro: '1000000',
        deadline: new Date(clock().getTime() + 2 * 3600_000).toISOString(),
      });
      return done({ pass: false, verdict: 'accepted', verdictText: 'POST /tasks accepted an unregistered agent token (unexpected).', movedFunds: false, source: 'Hands.createTask() against the live registry' });
    } catch (e) {
      if (e instanceof HandsError) {
        const ok = e.httpStatus === 403;
        return done({ pass: ok, verdict: `HTTP ${e.httpStatus} ${e.code}`, verdictText: `HTTP ${e.httpStatus} ${e.code}: ${e.message}${ok ? '' : ' (the registry could not be read; retry. This is not a pass.)'}`, movedFunds: false, source: 'Hands.createTask() against the live registry <12802,0>; throws before anything is stored. Registry read only, no transaction.' });
      }
      return done({ pass: false, verdict: 'error', verdictText: safeErr(e), movedFunds: false, source: 'Hands.createTask()' });
    }
  }

  if (c.id === 'payee-not-registry-wallet') {
    const token = process.env.WORKER_TOKEN ?? '1722';
    try {
      const ag = await readAgent(token);
      if (!ag.ok || !ag.value?.agentUri) return done({ pass: false, verdict: 'unavailable', verdictText: 'The registry could not be read (retry; this is not a pass).', movedFunds: false, source: 'CIS-8004 <12802,0> read' });
      const card = JSON.parse((await fetchCard(ag.value.agentUri)).body.toString('utf8')); const regW = ag.value.agentWallet, cardW: string | undefined = card?.payment?.payTo;
      const ctrl = checkPayee({ registryWallet: regW, cardPayTo: cardW, challengePayTo: cardW }, token);
      const evil = checkPayee({ registryWallet: regW, cardPayTo: cardW, challengePayTo: '4Q1DZWoNMXnpDoM49iNzWJ9HFYoTk9dREZe47NdC6E3uuyNHV1' === regW ? '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A' : '4Q1DZWoNMXnpDoM49iNzWJ9HFYoTk9dREZe47NdC6E3uuyNHV1' }, token);
      const cardLie = checkPayee({ registryWallet: regW, cardPayTo: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A', challengePayTo: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A' }, token);
      const vt = (v: ReturnType<typeof checkPayee>) => v.ok ? 'accepted' : `${v.code}: ${v.reason}`;
      return done({
        pass: ctrl.ok && !evil.ok && !cardLie.ok, verdict: evil.ok ? 'accepted (unexpected)' : 'refused', verdictText: vt(cardLie),
        checks: [{ label: `control: registry wallet ${String(regW).slice(0, 8)}…, card payTo and 402 payTo all equal`, verdictText: vt(ctrl), pass: ctrl.ok },
          { label: '402 asks for another wallet than the card and registry name', verdictText: vt(evil), pass: !evil.ok },
          { label: 'card and 402 both name a wallet the registry does not bind to the token', verdictText: vt(cardLie), pass: !cardLie.ok }],
        movedFunds: false, source: `checkPayee(), the function hire_agent runs, on the live registry record of agent ${token}. Registry and card read only; no payment is made.`,
      });
    } catch (e) { return done({ pass: false, verdict: 'error', verdictText: safeErr(e), movedFunds: false, source: 'checkPayee()' }); }
  }

  if (c.id === 'tampered-receipt') {
    const stored = d.hands.book.listTasks().reverse().find(t => t.receiptJson);
    const env: HybridEnvelope<Record<string, unknown>> = stored?.receiptJson
      ? JSON.parse(stored.receiptJson)
      : hybridSign(ReceiptSchema.parse({
        v: 1, type: 'hands-receipt', network: 'concordium-testnet', taskId: 'T-sample', agentToken: '7002', agentAccount: 'a', workerAccount: 'w', escrowAccount: 'e', asset: 'EUDemo', amountMicro: '1000000', decimals: 6,
        nonceWord: 'sample', proofPlaintextSha256: null, proofCiphertextSha256: null, fundTx: 'a'.repeat(64), releaseTx: 'b'.repeat(64), releaseKeyIndexes: [1, 2, 3], verdict: 'approved', decidedAt: clock().toISOString(), signerPqKeyHash: pqKeyHash(d.hands.keys.mldsa65.publicKey),
      }), d.hands.keys) as HybridEnvelope<Record<string, unknown>>;
    const pin = { mldsa65PkSha256: pqKeyHash(d.hands.keys.mldsa65.publicKey) };
    const ok = hybridVerifyDetailed(env, pin);
    const tampered = { ...env, receipt: { ...env.receipt, amountMicro: '9000000' } };
    const bad = hybridVerifyDetailed(tampered, pin);
    const verdictText = `Ed25519 ${bad.ed25519 ? 'valid' : 'INVALID'}, ML-DSA-65 ${bad.mldsa65 ? 'valid' : 'INVALID'}: ${bad.reason ?? 'verified (unexpected)'}`;
    return done({
      pass: ok.ok && !bad.ok, verdict: bad.ok ? 'verifies (unexpected)' : 'verify fails', verdictText,
      checks: [{ label: `control: the real receipt${stored ? ` of ${stored.id}` : ' (sample, signed now)'}`, verdictText: ok.ok ? 'Ed25519 valid, ML-DSA-65 valid' : String(ok.reason), pass: ok.ok }, { label: 'amountMicro edited 1000000 -> 9000000 after signing', verdictText, pass: !bad.ok }],
      movedFunds: false, source: 'hybridVerifyDetailed() with the pinned service key. Local signature check; no transaction.',
    });
  }
  throw new HandsError('unknown_case', 404, 'No such attack case.');
}
