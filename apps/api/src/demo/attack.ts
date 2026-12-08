import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Database from 'better-sqlite3';
import { PNG } from 'pngjs';
import { safeErr, checkPayee, readAgent, fetchCard, VerifierRefusal, newEdKey, signDigestHex, transferDigest, presignedRefundParams, policyParams, type VerifierPort, type TransferParams } from '@qhands/chain';
import { hybridSign, hybridVerifyDetailed, ReceiptSchema, pqKeyHash, type HybridEnvelope } from '@qhands/receipt';
import { Hands } from '../service.js';
import { TaskBook, type TaskRow, type ActionRow } from '../db.js';
import { DevVerifier } from '../dev-verifier.js';
import { checkPhotoContent } from '../photoContent.js';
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
const LOCAL_CASES = new Set(['wrong-nonce', 'out-of-radius', 'stale-capture', 'invalid-agent-badge', 'payee-not-registry-wallet', 'tampered-receipt', 'duplicate-photo', 'recipient-drift', 'funder-refund-no-fund-tx', 'dispute-refund-unsigned']);
export const mechanismOf = (c: { id: string; kind: AttackCase['kind'] }): Mechanism => c.kind === 'recorded tx' ? 'recorded' : LOCAL_CASES.has(c.id) ? 'local' : 'network';

const HIRE_GROUP = 'One hire, attacked';
export interface AttackCase { id: string; group: string; title: string; expect: string; kind: 'live check' | 'recorded tx'; mechanism: Mechanism;
  /** the row of the 13-attack hire table this case backs */
  hire?: { n: number; id: string; attack: string; expectCode: string; source: HireSource; badgeCheck: HireAttack['badgeCheck']; badgeWhy: string };
  /** one of the key permutations collapsed into the key grid row */
  keyGrid?: boolean;
  roles?: EscrowRole[]; rolesV2?: EscrowRoleV2[]; rolesV3?: EscrowRoleV3[]; note?: string; evidenceProbe?: string }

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
  { id: 'out-of-radius', group: 'Refused before the chain', title: 'Browser-reported location 5.6 km away (self-reported, not proof)', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8', note: 'The location is what the browser reports; it is not proof that the phone was there.' },
  { id: 'stale-capture', group: 'Refused before the chain', title: 'Old photo, taken before the nonce was issued', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'invalid-agent-badge', group: 'Agent gate', title: 'Agent token with no valid badge (999999)', expect: 'HTTP 403 from POST /tasks, nothing stored', kind: 'live check', note: 'Reads the real CIS-8004 registry <12802,0>.', evidenceProbe: 'E9' },
  { id: 'payee-not-registry-wallet', group: 'Agent pays agent', title: 'Pay a worker agent at a wallet the registry does not bind to it', expect: 'Refused before any payment: hire_agent pays only the registry payment wallet', kind: 'live check', note: 'Reads agent 1722 from the CIS-8004 registry and its card, then runs the same check hire_agent runs.' },
  { id: 'wrong-residence', group: 'The contract refuses (recorded on chain)', title: 'Worker verified as resident in US accepts a task for DK', expect: 'Rejected by the contract: WrongResidence (-15)', kind: 'recorded tx', note: 'Recorded finalized transactions from probe E14; the last two listed are the rejected accept calls.', evidenceProbe: 'E14' },
  { id: 'self-dealing', group: 'The contract refuses (recorded on chain)', title: 'The account that posted a task accepts it itself', expect: 'Rejected by the contract: SelfDealing (-16)', kind: 'recorded tx', note: 'Recorded finalized transactions from probe E14.', evidenceProbe: 'E14' },
  { id: 'tampered-receipt', group: 'Receipts', title: 'Receipt with the amount edited after signing', expect: 'Hybrid verification fails', kind: 'live check', evidenceProbe: 'E7' },
  { id: 'three-keys-one-verifier', group: 'Honest design finding', title: 'Agent + worker + ONE verifier key', expect: 'Accepted at protocol level (service policy requires both verifiers)', kind: 'recorded tx', note: 'Not a defence: this documents what the chain alone does NOT enforce.', evidenceProbe: 'E4b' },
  { id: 'release-correct-set', group: 'The positive path', title: 'Verifier A + B + worker release the wage', expect: 'Accepted, worker holds 0 CCD', kind: 'recorded tx', evidenceProbe: 'E5' },
  // one hire, attacked: the rows of the table at the top of /attack that no older case covers
  { id: 'duplicate-photo', group: HIRE_GROUP, title: 'The same photo is submitted for a second task', expect: 'Refused by the photo check: duplicate_photo', kind: 'live check', note: 'Runs the photo check on a synthetic picture in an in-memory store: once for task A (accepted), then the same bytes and a re-encoded near copy for task B.' },
  { id: 'v3-any-three', group: HIRE_GROUP, title: 'Any 3 of the 4 escrow keys try to pay out', expect: 'Rejected by the node: 3 of 4 keys, threshold 4', kind: 'live check', note: 'Node dry run of each 3-key set on the dedicated v3 attack escrow that holds nothing.', evidenceProbe: 'C3' },
  { id: 'recipient-drift', group: HIRE_GROUP, title: 'The pre-signed refund would pay the wage back to another account than the one that funds the escrow', expect: 'Refused by the API before funding: refund_recipient_mismatch', kind: 'live check', note: 'Runs the API funding step on a synthetic task in an in-memory task book; no chain call is reachable.' },
  { id: 'funder-refund-no-fund-tx', group: HIRE_GROUP, title: 'A refund to an account other than the poster, without the funding transaction that shows it paid the wage in', expect: 'Refused by the verifier: bad_transfer', kind: 'live check', note: 'Runs the verifier co-sign check on a synthetic escrow in memory: no key, chain or contract is touched.' },
  { id: 'dispute-refund-unsigned', group: HIRE_GROUP, title: 'An arbiter refund without the hirer\'s signed rejection', expect: 'Refused by the verifier: no_dispute_record', kind: 'live check', note: 'Sends a crafted attest request to verifier A over its HMAC client; the verifier refuses before it signs or sends anything.' },
];
// ------------------------------------------------------------------ one hire, attacked

/** What the official badge endpoint reads: the agent's own registry entry (a badge exists, status Active) and that its card hash matches the chain. */
export const OFFICIAL_BADGE_CHECK = {
  endpoint: 'https://agent-registry-mcp.concordium.com/v1/check-badge/<badge>?network=testnet',
  reads: ['agent badge'] as Surface[],
  summary: 'reads the agent\'s registry entry only: the badge exists, its status is Active and the card hash matches the chain. It sees no worker, photo, escrow, refund or payment.',
};
/** The part of a hire an attack changes. */
export type Surface = 'agent badge' | 'payee wallet' | 'worker identity' | 'contract rule' | 'photo' | 'receipt' | 'escrow keys' | 'refund path' | 'dispute';
export type HireSource = 'contract' | 'verifier' | 'API' | 'photo check' | 'node';
export interface HireAttack { n: number; id: string; attack: string; caseId: string; expectCode: string; source: HireSource; surface: Surface; badgeCheck: 'lets it through' | 'refuses'; badgeWhy: string }
const SURFACE_WHY: Record<Surface, string> = {
  'agent badge': 'the agent has no badge, which is exactly what the badge check reads',
  'payee wallet': 'the badge check never sees the 402 payment request or the wallet it names',
  'worker identity': 'the badge check reads the agent, not the worker\'s identity record',
  'contract rule': 'the badge check does not see who accepts a task',
  photo: 'the badge check never sees the photo or the nonce word',
  receipt: 'the badge check does not verify receipts',
  'escrow keys': 'the badge check does not see the escrow or its keys',
  'refund path': 'the badge check does not see refunds',
  dispute: 'the badge check does not see disputes',
};
/** The official badge check refuses an attack only when the attack changes something that check reads. */
export const badgeVerdict = (s: Surface): HireAttack['badgeCheck'] => (OFFICIAL_BADGE_CHECK.reads.includes(s) ? 'refuses' : 'lets it through');
const row = (n: number, id: string, attack: string, caseId: string, expectCode: string, source: HireSource, surface: Surface): HireAttack => ({ n, id, attack, caseId, expectCode, source, surface, badgeCheck: badgeVerdict(surface), badgeWhy: SURFACE_WHY[surface] });
/** The 13 attacks on one hire, top of /attack. `expectCode` is what QHands must answer; a run that answers anything else is shown red. */
export const HIRE_ATTACKS: HireAttack[] = [
  row(1, 'no-badge-agent', 'An agent with no badge (token 999999) posts a task', 'invalid-agent-badge', 'agent_badge_invalid', 'API', 'agent badge'),
  row(2, 'wallet-not-bound', 'The worker agent asks to be paid at a wallet the registry does not bind to it', 'payee-not-registry-wallet', 'payto_differs_from_card', 'API', 'payee wallet'),
  row(3, 'wrong-residence', 'A worker verified as resident in US accepts a task for DK', 'wrong-residence', 'WrongResidence (-15)', 'contract', 'worker identity'),
  row(4, 'self-dealing', 'The account that posted the task accepts it itself', 'self-dealing', 'SelfDealing (-16)', 'contract', 'contract rule'),
  row(5, 'wrong-nonce', 'The proof carries the wrong nonce word', 'wrong-nonce', 'wrong_nonce', 'photo check', 'photo'),
  row(6, 'old-photo', 'An old photo, taken before the nonce was issued', 'stale-capture', 'capture_before_nonce', 'photo check', 'photo'),
  row(7, 'duplicate-photo', 'The same photo is submitted for a second task', 'duplicate-photo', 'duplicate_photo', 'photo check', 'photo'),
  row(8, 'edited-receipt', 'The signed receipt is edited after signing (amount changed)', 'tampered-receipt', 'receipt_signature_invalid', 'API', 'receipt'),
  row(9, 'replayed-refund', 'The pre-signed refund is replayed after the wage was released', 'v3-refund-dead-after-release', 'Duplicate nonce', 'node', 'refund path'),
  row(10, 'any-three-keys', 'Any 3 of the 4 escrow keys try to pay out', 'v3-any-three', 'rejected_by_node', 'node', 'escrow keys'),
  row(11, 'recipient-drift', 'The pre-signed refund would pay another account than the one that funds the escrow', 'recipient-drift', 'refund_recipient_mismatch', 'API', 'refund path'),
  row(12, 'funder-refund-no-fund-tx', 'A refund to an account other than the poster, without the funding transaction', 'funder-refund-no-fund-tx', 'bad_transfer', 'verifier', 'refund path'),
  row(13, 'dispute-refund-unsigned', 'An arbiter refund without the hirer\'s signed rejection', 'dispute-refund-unsigned', 'no_dispute_record', 'verifier', 'dispute'),
];
const isKeyGrid = (c: Omit<AttackCase, 'mechanism'>) => c.kind === 'live check' && !!(c.roles || c.rolesV2 || c.rolesV3 || c.id === 'v3-team-keys-release' || c.id === 'v2-team-keys-release');
/** Every case, with the hire-table row it backs (if any) and whether it belongs to the key grid row. */
export const ATTACK_CASES: AttackCase[] = CASES.map(c => {
  const h = HIRE_ATTACKS.find(r => r.caseId === c.id);
  return { ...c, mechanism: mechanismOf(c), ...(h ? { hire: { n: h.n, id: h.id, attack: h.attack, expectCode: h.expectCode, source: h.source, badgeCheck: h.badgeCheck, badgeWhy: h.badgeWhy } } : {}), ...(isKeyGrid(c) ? { keyGrid: true } : {}) };
});

export interface AttackResult {
  case: string; title: string; kind: AttackCase['kind']; mechanism: Mechanism; pass: boolean; verdict: string; verdictText: string;
  /** true for every live check: a dry run, no funds can move. false for recorded transactions. */
  dryRun: boolean; movedFunds: boolean;
  checks?: { label: string; verdictText: string; pass: boolean }[]; ms: number;
  /** when this result was produced (server clock, ISO) */
  at: string; source: string;
  /** the refusal code the check observed (contract reject, verifier refusal, API error code, photo check, node answer) */
  code?: string;
  evidence: { file: string | null; probe?: string; status?: string; checks?: string; txs: { label: string; hash: string; explorer: string }[] };
}

export interface AttackDeps {
  hands: Hands; chain?: AttackChainPort; evidence: EvidenceStore; now?: () => Date;
  /** reads a worker agent's registry wallet and card payTo (default: the CIS-8004 registry and the card it names) */
  readPayee?: (token: string) => Promise<{ registryWallet: string | undefined; cardPayTo: string | undefined } | null>;
  /** the evidence directory (default: the one the evidence store reads) */
  evidenceDir?: string;
}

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
  // a node refusal always carries the code rejected_by_node (the key grid row and the 3-of-4 row compare against it)
  const done = (r: Omit<AttackResult, 'case' | 'title' | 'kind' | 'mechanism' | 'evidence' | 'dryRun' | 'ms' | 'at'>): AttackResult => ({ ...base, ms: Date.now() - t0, at: clock().toISOString(), ...(r.verdict === 'rejected by node' && !r.code ? { code: 'rejected_by_node' } : {}), ...r });

  if (c.kind === 'recorded tx') {
    const txs = ev.txs;
    const code = recordedCode(c.id, d);
    return done({ ...(code ? { code } : {}), pass: txs.length > 0, verdict: 'recorded', verdictText: txs.length ? `Recorded on testnet, not re-run: ${txs.map(t => t.hash.slice(0, 10) + '…').join(', ')}.` : 'No recorded transaction found in the evidence file.', movedFunds: false, source: 'evidence file' });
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
    return done({ ...(honest.outcome === 'rejected_by_node' ? { code: 'rejected_by_node' } : {}), pass: checks.every(x => x.pass), verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : honest.outcome === 'rejected_by_node' ? 'rejected by node' : honest.outcome, verdictText: unavailable ? unanswered(honest.message) : clean(honest.message), checks, movedFunds: accepted, source: `node dry-run on custody v3 attack escrow ${await v3.escrowAddress()} (4 keys, threshold 4, no hirer key, holds nothing)` });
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
      ...(v.ok ? {} : { code: v.code }),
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
        return done({ code: e.code, pass: ok, verdict: `HTTP ${e.httpStatus} ${e.code}`, verdictText: `HTTP ${e.httpStatus} ${e.code}: ${e.message}${ok ? '' : ' (the registry could not be read; retry. This is not a pass.)'}`, movedFunds: false, source: 'Hands.createTask() against the live registry <12802,0>; throws before anything is stored. Registry read only, no transaction.' });
      }
      return done({ pass: false, verdict: 'error', verdictText: safeErr(e), movedFunds: false, source: 'Hands.createTask()' });
    }
  }

  if (c.id === 'payee-not-registry-wallet') {
    const token = process.env.WORKER_TOKEN ?? '1722';
    try {
      const read = d.readPayee ?? readPayeeFromRegistry;
      const pr = await read(token);
      if (!pr) return done({ pass: false, verdict: 'unavailable', verdictText: 'The registry could not be read (retry; this is not a pass).', movedFunds: false, source: 'CIS-8004 <12802,0> read' });
      const regW = pr.registryWallet, cardW = pr.cardPayTo;
      const ctrl = checkPayee({ registryWallet: regW, cardPayTo: cardW, challengePayTo: cardW }, token);
      const evil = checkPayee({ registryWallet: regW, cardPayTo: cardW, challengePayTo: '4Q1DZWoNMXnpDoM49iNzWJ9HFYoTk9dREZe47NdC6E3uuyNHV1' === regW ? '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A' : '4Q1DZWoNMXnpDoM49iNzWJ9HFYoTk9dREZe47NdC6E3uuyNHV1' }, token);
      const cardLie = checkPayee({ registryWallet: regW, cardPayTo: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A', challengePayTo: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A' }, token);
      const vt = (v: ReturnType<typeof checkPayee>) => v.ok ? 'accepted' : `${v.code}: ${v.reason}`;
      return done({
        ...(evil.ok ? {} : { code: evil.code }),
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
      ...(bad.ok ? {} : { code: 'receipt_signature_invalid' }),
      pass: ok.ok && !bad.ok, verdict: bad.ok ? 'verifies (unexpected)' : 'verify fails', verdictText,
      checks: [{ label: `control: the real receipt${stored ? ` of ${stored.id}` : ' (sample, signed now)'}`, verdictText: ok.ok ? 'Ed25519 valid, ML-DSA-65 valid' : String(ok.reason), pass: ok.ok }, { label: 'amountMicro edited 1000000 -> 9000000 after signing', verdictText, pass: !bad.ok }],
      movedFunds: false, source: 'hybridVerifyDetailed() with the pinned service key. Local signature check; no transaction.',
    });
  }
  if (c.id === 'v3-any-three') {
    const v3 = d.chain?.v3;
    if (!v3) return done({ pass: false, verdict: 'unavailable', verdictText: 'This API instance has no custody v3 node dry-run port wired.', movedFunds: false, source: 'node dry-run' });
    if (v3.available && !(await v3.available())) return done({ pass: false, verdict: 'unavailable', verdictText: 'The custody v3 attack escrow is not provisioned on this API host yet. Not a pass.', movedFunds: false, source: 'node dry-run' });
    const sets = ROLES_V3.map(drop => ROLES_V3.filter(r => r !== drop));
    const rs: SpendAttempt[] = []; for (const set of sets) rs.push(await v3.spend(set));
    const checks = sets.map((set, i) => ({ label: `${set.map(x => ROLE_NAME[x]).join(' + ')} (3 of 4 keys)`, verdictText: clean(rs[i]!.message), pass: rs[i]!.outcome === 'rejected_by_node' }));
    const accepted = rs.some(r => r.outcome === 'ACCEPTED'), unavailable = rs.some(r => r.outcome === 'node_unavailable');
    const allRejected = rs.every(r => r.outcome === 'rejected_by_node');
    return done({ ...(allRejected ? { code: 'rejected_by_node' } : {}), pass: allRejected, verdict: accepted ? 'ACCEPTED (unexpected)' : unavailable ? 'unavailable' : allRejected ? 'rejected by node' : 'refused', verdictText: unavailable ? unanswered(rs.find(r => r.outcome === 'node_unavailable')!.message) : clean(rs[0]!.message), checks, movedFunds: accepted, source: `node dry-run on custody v3 attack escrow ${await v3.escrowAddress()} (4 keys, threshold 4, no hirer key, holds nothing)` });
  }

  if (c.id === 'duplicate-photo') {
    const r = await duplicatePhotoCheck(clock());
    return done({ ...(r.code ? { code: r.code } : {}), pass: r.pass, verdict: r.pass ? 'refused' : r.code ? 'refused' : 'accepted', verdictText: r.verdictText, checks: r.checks, movedFunds: false, source: 'checkPhotoContent(), the photo check the phone path runs before payment, on a synthetic picture in an in-memory store. No transaction.' });
  }

  if (c.id === 'recipient-drift') {
    const r = await recipientDriftCheck(d.hands, clock());
    return done({ ...(r.code ? { code: r.code } : {}), pass: r.pass, verdict: r.code === 'refund_recipient_mismatch' ? 'refused' : 'error', verdictText: r.verdictText, checks: r.checks, movedFunds: false, source: 'The API funding step (the one that runs before the wage is locked) on a synthetic custody v3 task in an in-memory task book. The chain port of that sandbox refuses every call, so no transaction can be built or sent.' });
  }

  if (c.id === 'funder-refund-no-fund-tx') {
    const r = await funderRefundCheck();
    return done({ ...(r.code ? { code: r.code } : {}), pass: r.pass, verdict: r.unavailable ? 'unavailable' : r.code ? 'refused' : 'error', verdictText: r.verdictText, checks: r.checks, movedFunds: false, source: 'VerifierCore.cosignTransfer(), the verifier co-sign check, on a synthetic custody v3 escrow with in-memory keys and contract reads. No key, chain or contract is touched.' });
  }

  if (c.id === 'dispute-refund-unsigned') {
    const r = await unsignedDisputeCheck(d.hands.verifier);
    return done({ ...(r.code ? { code: r.code } : {}), pass: r.code === 'no_dispute_record', verdict: r.code ? `refused: ${r.code}` : r.unavailable ? 'unavailable' : 'error', verdictText: r.verdictText, movedFunds: false, source: 'The API\'s verifier client sends a crafted attest request (reason arbiter_refund, no dispute record) to verifier A. The verifier refuses before it signs or sends anything; no funds, no chain write.' });
  }

  throw new HandsError('unknown_case', 404, 'No such attack case.');
}

/** The key permutations, shown as one row: "key grid: refused by the node (Concordium's rule, not ours)". */
export const KEY_GRID_CASE_IDS: string[] = ATTACK_CASES.filter(c => c.keyGrid).map(c => c.id);
export const KEY_GRID_ROW = { id: 'key-grid', attack: 'Every other combination of escrow keys (custody v3, v2 and v1)', expectCode: 'rejected_by_node', source: 'node' as HireSource, label: 'key grid: refused by the node (Concordium\'s rule, not ours)', caseIds: KEY_GRID_CASE_IDS, badgeCheck: badgeVerdict('escrow keys'), badgeWhy: SURFACE_WHY['escrow keys'] };
/** A hire row is green only when the run answered with exactly the expected code. */
export const hireRowPass = (r: HireAttack, res: Pick<AttackResult, 'pass' | 'code'> | undefined): boolean => !!res && res.pass && res.code === r.expectCode;
/** Counts for the Home counter, from the stored live results (attack_runs, the table /funnel/live reads). Recorded rows are linked, not run. */
export function hireCounts(stored: { case_id: string; pass: number | boolean; moved: number | boolean }[]) {
  const byId = new Map(stored.map(x => [x.case_id, x]));
  const live = HIRE_ATTACKS.filter(r => ATTACK_CASES.find(c => c.id === r.caseId)?.kind === 'live check');
  const runRows = live.filter(r => byId.has(r.caseId));
  return { rows: HIRE_ATTACKS.length, liveRows: live.length, recordedRows: HIRE_ATTACKS.length - live.length, run: runRows.length, passed: runRows.filter(r => !!byId.get(r.caseId)!.pass).length, movedFunds: runRows.filter(r => !!byId.get(r.caseId)!.moved).length };
}

/** The refusal code a recorded case shows, read from its evidence file (the contract reject reason or the node answer). */
function recordedCode(id: string, d: AttackDeps): string | undefined {
  const dir = d.evidenceDir ?? (d.evidence as unknown as { dir?: string }).dir;
  if (!dir || !existsSync(dir)) return undefined;
  const files = (re: RegExp) => readdirSync(dir).filter(f => re.test(f)).sort();
  const read = (f: string) => { try { return JSON.parse(readFileSync(resolve(dir, f), 'utf8')); } catch { return null; } };
  if (id === 'wrong-residence' || id === 'self-dealing') {
    const want = id === 'wrong-residence' ? 'WrongResidence' : 'SelfDealing';
    for (const f of files(/^m1-run-.*\.json$/).reverse()) {
      const p = (read(f)?.probes ?? []).find((x: any) => x.id === 'E14'); if (!p) continue;
      const hit = (p.detail?.checks ?? []).find((c: any) => c.pass && c.info === want);
      return hit ? `${want} (${want === 'WrongResidence' ? -15 : -16})` : undefined;
    }
    return undefined;
  }
  if (id === 'v3-refund-dead-after-release') {
    const f = files(/^custody-v3-\d{4}-.*\.json$/).pop(); if (!f) return undefined;
    const p = (read(f)?.probes ?? []).find((x: any) => x.id === 'C8');
    const m = /Duplicate nonce/i.exec(String(p?.result?.message ?? ''));
    return p?.pass && m ? 'Duplicate nonce' : undefined;
  }
  return undefined;
}

async function readPayeeFromRegistry(token: string) {
  const ag = await readAgent(token);
  if (!ag.ok || !ag.value?.agentUri) return null;
  const card = JSON.parse((await fetchCard(ag.value.agentUri)).body.toString('utf8'));
  return { registryWallet: ag.value.agentWallet as string | undefined, cardPayTo: card?.payment?.payTo as string | undefined };
}

/** A synthetic picture (no camera, no project sample): a seeded pattern above a plain caption band. */
function syntheticPhoto(seed: number, shift = 0): Buffer {
  const w = 160, h = 160, png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, v = ((x * 7 + y * 13 + seed * 31) ^ (x * y + seed)) & 255;
    png.data[i] = Math.min(255, v + shift); png.data[i + 1] = (v * 3 + seed) & 255; png.data[i + 2] = (255 - v) & 255; png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

async function duplicatePhotoCheck(now: Date) {
  const db = new Database(':memory:');
  try {
    const word = 'amber-falcon-4821';
    const reader = { name: 'fixed reader (synthetic picture)', read: async () => word };
    const run = (taskId: string, bytes: Buffer) => checkPhotoContent({ db, taskId, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), nonceWord: word, ocr: async () => word, readers: [reader], samples: { sha: new Set(), dhash: [] }, now: now.toISOString() });
    const original = syntheticPhoto(7), nearCopy = syntheticPhoto(7, 2);
    const first = await run('T-attack-photo-a', original);
    const same = await run('T-attack-photo-b', original);
    const near = await run('T-attack-photo-c', nearCopy);
    const dup = (cs: { label: string; ok: boolean; detail: string }[]) => cs.find(c => c.label.startsWith('Duplicate'));
    const firstOk = first.every(c => c.ok), sameDup = dup(same), nearDup = dup(near);
    const refused = !!sameDup && !sameDup.ok && !!nearDup && !nearDup.ok;
    return {
      pass: firstOk && refused, code: refused ? 'duplicate_photo' : undefined,
      verdictText: refused ? `duplicate_photo: ${sameDup!.detail}` : 'The second submission was not refused (unexpected).',
      checks: [
        { label: 'control: the picture for task A passes every photo check', verdictText: firstOk ? 'accepted' : first.filter(c => !c.ok).map(c => c.detail).join('; '), pass: firstOk },
        { label: 'the same bytes for task B', verdictText: sameDup ? `${sameDup.ok ? 'accepted' : 'duplicate_photo'}: ${sameDup.detail}` : 'not checked', pass: !!sameDup && !sameDup.ok },
        { label: 'a re-encoded near copy for task C', verdictText: nearDup ? `${nearDup.ok ? 'accepted' : 'duplicate_photo'}: ${nearDup.detail}` : 'not checked', pass: !!nearDup && !nearDup.ok },
      ],
    };
  } finally { db.close(); }
}

/** Addresses used only inside the in-memory sandboxes below (well-formed testnet addresses; nothing is sent to them). */
const SB = { poster: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A', funder: '4Q1DZWoNMXnpDoM49iNzWJ9HFYoTk9dREZe47NdC6E3uuyNHV1', escrow: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE' };
const SANDBOX_STOP = 'sandbox: no chain call is allowed here';

async function recipientDriftCheck(live: Hands, now: Date) {
  const run = async (refundTo: string) => {
    const stop = () => { throw new Error(SANDBOX_STOP); };
    const chain = new Proxy({}, { get: () => stop }) as Hands['chain'];
    const sb = new Hands({ book: new TaskBook(':memory:'), chain, registry: { checkBadge: async () => ({ state: 'valid', agent: { status: 'Active', ownerAccount: SB.poster } }) } as unknown as Hands['registry'], workers: new DevVerifier([]), serviceKeys: live.keys, verifier: new Proxy({}, { get: () => stop }) as Hands['verifier'], now: () => now });
    const iso = now.toISOString(), id = 'T-attack-drift';
    const task: TaskRow = {
      id, agentToken: '1716', agentAccount: SB.funder, ownerAccount: SB.poster, agentPublicKey: '11'.repeat(32), agentKemPublicKey: '22'.repeat(32), question: 'sandbox', placeLabel: 'sandbox', lat: 0, lon: 0, radiusM: 100, wageMicro: '1000000',
      deadline: new Date(now.getTime() + 3600_000).toISOString(), status: 'escrow_deployed' as TaskRow['status'], workerAccount: SB.escrow, workerPublicKey: '33'.repeat(32), nonceWord: null, nonceIssuedAt: null, escrowAccount: SB.escrow, escrowCredNumber: 1,
      deployTx: null, fundTx: null, releaseTx: null, refundTx: null, proofSealedJson: null, proofMetaJson: null, proofPlaintextSha256: null, proofCiphertextSha256: null, proofSubmittedAt: null, rejectReason: null, verdict: null, releaseKeyIndexesJson: null,
      receiptJson: null, receiptHash: null, anchorTx: null, anchorDataHex: null, anchorError: null, agentSecretHash: 'x', workerSecretHash: null, pqKeyHash: null, hireSigJson: null, controlAccount: null, policyTaskId: null, policyPostTx: null, policyAcceptTx: null,
      policySubmitTx: null, attestTx: null, workerRecordTx: null, country: null, policyInstance: null, custodyVersion: '3', workerPublicKeyB: '44'.repeat(32), createdAt: iso, updatedAt: iso,
    };
    sb.book.insertTask(task);
    const pre = presignedRefundParams({ escrow: SB.escrow, agentAccount: refundTo, micro: '1000000', sponsor: SB.poster, deadline: task.deadline, taskId: id, version: 3 });
    sb.book.insertAction({ id: 'A-presign', taskId: id, kind: 'refund_presign', paramsJson: JSON.stringify(pre), digest: '55'.repeat(32), rolesNeeded: ['worker'], sigs: { worker: '66'.repeat(64), workerB: '77'.repeat(64) }, state: 'done', resultTx: null, error: null, createdAt: iso });
    const fund: TransferParams = { sender: SB.funder, recipient: SB.escrow, micro: '1000000', nonce: '1', expirySec: Math.floor(now.getTime() / 1000) + 600, numSignatures: 1, sponsor: SB.poster } as TransferParams;
    const act: ActionRow = { id: 'A-fund', taskId: id, kind: 'fund', paramsJson: JSON.stringify(fund), digest: '88'.repeat(32), rolesNeeded: ['agent'], sigs: { agent: '99'.repeat(64) }, state: 'open', resultTx: null, error: null, createdAt: iso };
    try { await (sb as unknown as { execFund(t: TaskRow, a: ActionRow): Promise<void> }).execFund(sb.book.getTask(id)!, act); return { code: 'none', message: 'funding went through (unexpected)' }; }
    catch (e) { return e instanceof HandsError ? { code: e.code, message: e.message } : { code: (e as Error).message === SANDBOX_STOP ? 'reached_chain' : 'error', message: (e as Error).message }; }
  };
  const control = await run(SB.funder), drift = await run(SB.poster);
  const pass = control.code === 'reached_chain' && drift.code === 'refund_recipient_mismatch';
  return {
    pass, code: drift.code === 'refund_recipient_mismatch' ? drift.code : undefined, verdictText: `${drift.code}: ${drift.message}`,
    checks: [
      { label: 'control: the pre-signed refund returns the wage to the funding account', verdictText: control.code === 'reached_chain' ? 'the check passed; the sandbox stopped at the chain call' : `${control.code}: ${control.message}`, pass: control.code === 'reached_chain' },
      { label: 'the pre-signed refund names the posting account, another account funds', verdictText: `${drift.code}: ${drift.message}`, pass: drift.code === 'refund_recipient_mismatch' },
    ],
  };
}

async function funderRefundCheck() {
  let mod: any;
  try { mod = await import('@qhands/verifier'); } catch (e) { return { pass: false, unavailable: true, code: undefined, verdictText: 'The verifier code is not installed on this API host, so this check cannot run here. Not a pass.', checks: [] }; }
  const { VerifierCore, KeyStore } = mod;
  const taskId = 'T-attack-funder', policyTaskId = '900001', wage = '1000000';
  const store = new KeyStore(Buffer.alloc(32, 3));
  const k = store.getOrCreate(taskId);
  const worker = newEdKey(), workerB = newEdKey();
  const attestTx = 'ab'.repeat(32), fundTx = 'cd'.repeat(32), verifierAccount = SB.poster;
  const chain = {
    readEscrowStructure: async () => ({ credentialThreshold: 4, keyIndexes: [0, 1, 2, 3], keys: { 0: worker.publicKey, 1: workerB.publicKey, 2: k.a.publicKey, 3: k.b.publicKey } }),
    eudemoBalanceMicro: async () => BigInt(wage),
    transferDigest: (p: TransferParams) => transferDigest(p),
    verifyEscrowPayload: () => ({ ok: true }),
    readTransfer: async (h: string) => (h === fundTx ? { ok: true, transfers: [{ from: SB.funder, to: SB.escrow, amountMicro: wage, tokenId: 'EUDemo' }] } : { ok: false, transfers: [] }),
  };
  const policy = {
    verifierAddress: async () => verifierAccount,
    viewTask: async () => ({ ok: true, value: { agentToken: '1716', agentAccount: SB.poster, escrow: SB.escrow, wage, deadlineMs: 0, country: '00', worker: null, status: 'Refunded', proofHash: null, blind: false, workerToken: null } }),
    viewWorker: async () => ({ ok: false, reject: 'none' }),
    readTx: async (h: string) => ({ hash: h, explorer: '', ok: h === attestTx, reject: null, sender: verifierAccount, method: 'attest_refund', paramHex: policyParams.attestRefund({ taskId: policyTaskId, disputeForAgent: false }).toString('hex'), events: [], costMicro: '0', sponsorCostMicro: '0', ms: 0, contract: null }),
    send: async () => { throw new Error(SANDBOX_STOP); },
  };
  const core = new VerifierCore(store, chain, { policy, requirePolicyAttest: true });
  const params = presignedRefundParams({ escrow: SB.escrow, agentAccount: SB.funder, micro: wage, sponsor: SB.poster, deadline: Date.now() - 86_400_000, taskId, version: 3 });
  const digest = await transferDigest(params);
  const req = async (withFundTx: boolean) => ({ taskId, kind: 'refund', params, digest, partySignature: await signDigestHex(digest, worker.signingKey), extraSignatures: { 1: await signDigestHex(digest, workerB.signingKey) }, policyAttest: { policyTaskId, attestTx },
    facts: { reason: 'no_proof_by_deadline', recipient: SB.funder, amountMicro: wage, deadline: new Date(Date.now() - 86_400_000).toISOString(), autoReleaseGraceHours: 24, proofCiphertextSha256: null, proofPlaintextSha256: null, ...(withFundTx ? { fundTx } : {}) } });
  const attempt = async (withFundTx: boolean) => { try { await core.cosignTransfer(await req(withFundTx)); return { code: 'signed', message: 'the verifier signed' }; } catch (e) { return e instanceof VerifierRefusal || (e as any)?.name === 'VerifierRefusal' ? { code: (e as VerifierRefusal).code, message: (e as Error).message } : { code: 'error', message: safeErr(e) }; } };
  // the attack first: the control run below then signs (in memory) and records a refund decision for this synthetic task
  const attack = await attempt(false);
  const control = await attempt(true);
  const pass = control.code === 'signed' && attack.code === 'bad_transfer';
  return {
    pass, unavailable: false, code: attack.code === 'bad_transfer' ? 'bad_transfer' : undefined, verdictText: `${attack.code}: ${attack.message}`,
    checks: [
      { label: 'control: the refund goes to the account whose funding transaction the verifier reads', verdictText: control.code === 'signed' ? 'signed (in memory; nothing is sent)' : `${control.code}: ${control.message}`, pass: control.code === 'signed' },
      { label: 'the same refund to that account without the funding transaction', verdictText: `${attack.code}: ${attack.message}`, pass: attack.code === 'bad_transfer' },
    ],
  };
}

async function unsignedDisputeCheck(verifier: VerifierPort) {
  try {
    await verifier.attest({ taskId: 'T-attack-unsigned-dispute', policyTaskId: '0', kind: 'refund', reason: 'arbiter_refund' });
    return { code: undefined, unavailable: false, verdictText: 'The verifier attested (unexpected).' };
  } catch (e) {
    if (e instanceof VerifierRefusal || (e as any)?.name === 'VerifierRefusal') return { code: (e as VerifierRefusal).code, unavailable: false, verdictText: `${(e as VerifierRefusal).code}: ${(e as Error).message}` };
    return { code: undefined, unavailable: true, verdictText: `The verifier did not answer (${clean(safeErr(e))}). Not checked: this is not a pass.` };
  }
}
