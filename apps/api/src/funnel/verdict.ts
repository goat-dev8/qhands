/**
 * Free hire verdict: PAY / HOLD / BLOCK with six checks and a coverage list. Pure decision logic over injected facts, so it is testable offline.
 *
 * Rules (fail closed):
 *  - any check that FAILED          -> BLOCK
 *  - else any check that WARNS, or that could not be checked (not_checked) -> HOLD
 *  - else (every applicable check passed)                                   -> PAY
 *  - an answer of HTTP 429 or 5xx from the official badge endpoint, or a timeout, is "not_checked", never a pass.
 * The verdict never says anything about the quality of the agent's code or the reputation of its business (the badge does not prove either).
 */
export type CheckId = 'badge' | 'card_hash' | 'payee_binding' | 'worker_credential' | 'owner_proof' | 'contract_decision';
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'not_checked' | 'not_applicable';
export interface Check { id: CheckId; title: string; status: CheckStatus; detail: string; source: string; link?: { label: string; url: string }; reason?: string }
export type VerdictWord = 'PAY' | 'HOLD' | 'BLOCK';
export interface Verdict {
  verdict: VerdictWord;
  subject: { kind: 'agent' | 'task'; agentToken: string; badgeAddress: string; taskId?: string; policyTaskId?: string | null; worker?: string | null };
  checks: Check[];
  coverage: { checked: CheckId[]; not_checked: { id: CheckId; reason: string }[]; not_applicable: { id: CheckId; reason: string }[]; outOfScope: string[] };
  reasons: string[];
  labels: string[];
  failClosed: true;
  at: string;
  network: 'concordium-testnet' | 'concordium-mainnet';
}

export const CHECK_TITLES: Record<CheckId, string> = {
  badge: 'Agent badge (official Concordium check)', card_hash: 'Agent card hash equals the on-chain metadata hash', payee_binding: 'Payee binding',
  worker_credential: 'Worker credential (Verify & Access record)', owner_proof: 'Owner proof (VRA and VAA anchors)', contract_decision: 'Contract decision (view_task)',
};
export const OUT_OF_SCOPE = ['Whether the agent\'s code is good (the badge does not prove it).', 'Whether the business behind the agent is reputable (the badge does not prove it).', 'Any reputation or rating: QHands shows identity facts only.', 'Whether the agent is allowed to spend (the badge does not prove it; spending above the cap needs the owner\'s approval).'];

export function decide(checks: Check[]): { verdict: VerdictWord; reasons: string[] } {
  const reasons: string[] = [];
  const fails = checks.filter(c => c.status === 'fail'), soft = checks.filter(c => c.status === 'warn' || c.status === 'not_checked');
  for (const c of fails) reasons.push(`${c.title}: ${c.detail}`);
  for (const c of soft) reasons.push(`${c.title}: ${c.status === 'not_checked' ? 'not checked, ' : ''}${c.detail}`);
  const passed = checks.filter(c => c.status === 'pass').length;
  if (fails.length) return { verdict: 'BLOCK', reasons };
  if (soft.length || passed === 0) return { verdict: 'HOLD', reasons: passed === 0 && !soft.length ? ['Nothing could be checked.'] : reasons };
  return { verdict: 'PAY', reasons: ['Every applicable check passed.'] };
}

export function coverageOf(checks: Check[]): Verdict['coverage'] {
  return {
    checked: checks.filter(c => c.status !== 'not_checked' && c.status !== 'not_applicable').map(c => c.id),
    not_checked: checks.filter(c => c.status === 'not_checked').map(c => ({ id: c.id, reason: c.detail })),
    not_applicable: checks.filter(c => c.status === 'not_applicable').map(c => ({ id: c.id, reason: c.detail })),
    outOfScope: OUT_OF_SCOPE,
  };
}

// ---------------------------------------------------------------- facts and the six checks
export type OfficialBadgeAnswer = { status: number; json?: { badge_valid?: boolean; issues?: unknown[]; checks?: Record<string, unknown>; network?: string; queried_network?: string } } | { error: string };
export type Network = 'testnet' | 'mainnet';
/** Registry (CIS-8004) and badge (CIS-8) contracts per network. The badge address encodes the registry index. */
export const NETWORK_CONTRACTS: Record<Network, { registry: string; registryIndex: number; cis8: string }> = {
  testnet: { registry: '<12802,0>', registryIndex: 12802, cis8: '<12801,0>' },
  mainnet: { registry: '<10082,0>', registryIndex: 10082, cis8: '<10081,0>' },
};
export const officialBadgeUrl = (addr: string, network: Network = 'testnet') => `https://agent-registry-mcp.concordium.com/v1/check-badge/${encodeURIComponent(addr)}?network=${network}`;

/** One issue from the official endpoint as text. Issues are objects ({ severity, field, message, ... }); never print "[object Object]". */
export function issueText(issue: unknown): string {
  if (issue == null) return 'unknown issue';
  if (typeof issue === 'string') return issue;
  if (typeof issue === 'object') {
    const o = issue as { code?: unknown; message?: unknown };
    if (typeof o.code === 'string' && o.code) return o.code;
    if (typeof o.message === 'string' && o.message) return o.message;
    try { return JSON.stringify(issue); } catch { return 'unreadable issue'; }
  }
  return String(issue);
}

/** The official endpoint verifies a badge against its own network and only WARNS when you queried another one. For a payment that is a failure. */
export function networkMismatch(o: OfficialBadgeAnswer, queried: Network): string | null {
  if ('error' in o || !o.json) return null;
  const j = o.json;
  const issue = (Array.isArray(j.issues) ? j.issues : []).find(i => !!i && typeof i === 'object' && (i as { field?: unknown }).field === 'network');
  if (issue) return issueText(issue);
  if (typeof j.network === 'string' && j.network !== queried) return `this is a ${j.network} badge; you asked about ${queried}`;
  return null;
}
export interface AgentFacts {
  /** own chain read of the registry and the card (authority) */
  state: 'valid' | 'invalid' | 'unknown'; reason: string; registered: boolean; active: boolean; hashMatchesChain: boolean | null;
  registryWallet: string | null; cardPayTo: string | null; owner: string | null;
}
export interface OwnerProofFacts { vraTx: string; vaaTx: string; validUntil: string; expired: boolean }
export interface WorkerFacts { found: boolean; reject?: string | null; unreadable?: string; expiresMs?: number; residence?: string; vaaTx?: string; demoRecord?: boolean }
export interface TaskFacts {
  id: string; policyTaskId: string | null; policyInstance: string | null; status: string; deadlineMs: number; workerAccount: string | null; workerIsAgent: boolean; country: string | null;
  contract: { read: 'ok'; status: 'Posted' | 'Accepted' | 'ProofSubmitted' | 'Released' | 'Refunded'; worker: string | null; country: string; workerToken?: string | null } | { read: 'unreadable'; why: string } | { read: 'none' };
}
export interface VerdictFacts {
  token: string; badgeAddress: string; official: OfficialBadgeAnswer; agent: AgentFacts; ownerProof: OwnerProofFacts | null; task?: TaskFacts; worker?: WorkerFacts; nowMs: number;
  /** defaults to testnet */
  network?: Network;
}

const explorer = (h: string) => `https://ccdexplorer.io/testnet/transaction/${h}`;

export function runChecks(f: VerdictFacts): Check[] {
  const out: Check[] = [];
  const add = (id: CheckId, status: CheckStatus, detail: string, source: string, link?: Check['link']) => out.push({ id, title: CHECK_TITLES[id], status, detail, source, ...(link ? { link } : {}) });

  // 1. official badge endpoint
  const net: Network = f.network ?? 'testnet';
  const officialUrl = officialBadgeUrl(f.badgeAddress, net);
  const o = f.official;
  const mismatch = networkMismatch(o, net);
  const reg = NETWORK_CONTRACTS[net].registry;
  if ('error' in o) add('badge', 'not_checked', `the official endpoint did not answer (${o.error.slice(0, 80)}); this is not a pass`, 'Concordium agent-registry-mcp check-badge', { label: 'official check', url: officialUrl });
  else if (o.status === 429 || o.status >= 500) add('badge', 'not_checked', `the official endpoint answered HTTP ${o.status}${o.status === 429 ? ' (rate limited)' : ''}; this is not a pass`, 'Concordium agent-registry-mcp check-badge', { label: 'official check', url: officialUrl });
  else if (o.status === 200 && mismatch) { add('badge', 'fail', `network_mismatch: ${mismatch.slice(0, 160)}`, 'Concordium agent-registry-mcp check-badge', { label: 'official check', url: officialUrl }); out[out.length - 1].reason = 'network_mismatch'; }
  else if (o.status === 200 && o.json?.badge_valid === true) add('badge', 'pass', `badge_valid is true for this token on ${net}`, 'Concordium agent-registry-mcp check-badge', { label: 'official check', url: officialUrl });
  else if (o.status === 200 || o.status === 404) add('badge', 'fail', o.status === 404 ? 'the official endpoint does not know this token' : `badge_valid is false${Array.isArray(o.json?.issues) && o.json!.issues!.length ? ': ' + o.json!.issues!.map(issueText).join('; ').slice(0, 160) : ''}`, 'Concordium agent-registry-mcp check-badge', { label: 'official check', url: officialUrl });
  else add('badge', 'not_checked', `the official endpoint answered HTTP ${o.status}; this is not a pass`, 'Concordium agent-registry-mcp check-badge', { label: 'official check', url: officialUrl });

  // 2. card hash against our own read of the chain
  const a = f.agent;
  if (a.state === 'unknown') add('card_hash', 'not_checked', a.reason, `registry ${reg} metadata_hash vs sha256 of the served card`);
  else if (!a.registered) add('card_hash', 'fail', 'the token is not registered in the registry', `registry ${reg}`);
  else if (!a.active) add('card_hash', 'fail', 'the registry status of this agent is not Active', `registry ${reg}`);
  else if (a.hashMatchesChain === true) add('card_hash', 'pass', 'sha256 of the served card equals the on-chain metadata_hash', `registry ${reg} metadata_hash vs sha256 of the served card`);
  else if (a.hashMatchesChain === false) add('card_hash', 'fail', 'sha256 of the served card differs from the on-chain metadata_hash', `registry ${reg} metadata_hash vs sha256 of the served card`);
  else add('card_hash', 'fail', a.reason, `registry ${reg} metadata_hash vs sha256 of the served card`);

  // 3. payee binding
  if (!f.task) {
    if (a.state === 'unknown') add('payee_binding', 'not_checked', a.reason, 'registry agentWallet vs the card payTo');
    else if (!a.registryWallet) add('payee_binding', 'fail', 'the registry binds no payment wallet (agentWallet) to this token', 'registry agentWallet');
    else if (!a.cardPayTo) add('payee_binding', 'warn', 'the card names no payTo wallet to compare with the registry wallet', 'registry agentWallet vs the card payTo');
    else if (a.cardPayTo !== a.registryWallet) add('payee_binding', 'fail', `the card asks to be paid at ${a.cardPayTo.slice(0, 10)}…, the registry binds ${a.registryWallet.slice(0, 10)}…`, 'registry agentWallet vs the card payTo');
    else add('payee_binding', 'pass', `the card payTo equals the registry agentWallet ${a.registryWallet.slice(0, 10)}…`, 'registry agentWallet vs the card payTo');
  } else {
    const t = f.task;
    if (!t.workerAccount) add('payee_binding', 'warn', 'no worker has accepted this task yet, so there is no payee to bind', 'task book vs qhands_policy view_task');
    else if (t.contract.read === 'unreadable') add('payee_binding', 'not_checked', `the policy contract could not be read (${t.contract.why.slice(0, 80)})`, 'task book vs qhands_policy view_task');
    else if (t.contract.read === 'none') add('payee_binding', 'warn', 'this task has no policy task id, so the contract cannot confirm the payee', 'task book vs qhands_policy view_task');
    else if (t.contract.worker !== t.workerAccount) add('payee_binding', 'fail', `the worker the API recorded (${t.workerAccount.slice(0, 10)}…) is not the worker the contract recorded at accept (${(t.contract.worker ?? 'none').slice(0, 10)}…)`, 'task book vs qhands_policy view_task');
    else add('payee_binding', 'pass', `the account the money goes to (${t.workerAccount.slice(0, 10)}…) is the worker recorded by the contract at accept`, 'task book vs qhands_policy view_task');
  }

  // 4. worker credential
  if (!f.task) add('worker_credential', 'not_applicable', 'no task given, so no worker is named; ask with ?task=<id> to check the worker', 'qhands_policy view_worker');
  else if (f.task.workerIsAgent) add('worker_credential', 'not_applicable', 'the worker is an agent (checked by its own badge), not a human', 'qhands_policy view_worker');
  else if (!f.task.workerAccount) add('worker_credential', 'warn', 'no worker has accepted this task yet', 'qhands_policy view_worker');
  else {
    const w = f.worker;
    if (!w || w.unreadable) add('worker_credential', 'not_checked', `the worker record could not be read (${(w?.unreadable ?? 'no read').slice(0, 80)})`, 'qhands_policy view_worker');
    else if (!w.found) add('worker_credential', 'fail', `the contract has no worker record for this account (${w.reject ?? 'WorkerNotFound'})`, 'qhands_policy view_worker');
    else if ((w.expiresMs ?? 0) <= f.nowMs) add('worker_credential', 'fail', `the worker record expired on ${new Date(w.expiresMs!).toISOString().slice(0, 10)} (the contract would refuse with WorkerExpired)`, 'qhands_policy view_worker', w.vaaTx ? { label: 'VAA', url: explorer(w.vaaTx) } : undefined);
    else if (f.task.country && f.task.country !== '00' && w.residence !== f.task.country) add('worker_credential', 'fail', `the worker record says residence ${w.residence}, the task needs ${f.task.country} (the contract would refuse with WrongResidence)`, 'qhands_policy view_worker');
    else add('worker_credential', 'pass', `record valid until ${new Date(w.expiresMs!).toISOString().slice(0, 10)}, residence ${w.residence}${w.demoRecord ? '. TEAM DEMO record: a labelled team value, not an identity verification' : ', backed by a Verify & Access audit record'}`, 'qhands_policy view_worker', w.vaaTx && !w.demoRecord ? { label: 'VAA', url: explorer(w.vaaTx) } : undefined);
  }

  // 5. owner proof
  const p = f.ownerProof;
  if (!p) add('owner_proof', 'warn', 'no owner proof (VRA and VAA anchors) is on file for this agent', 'owner proof anchors');
  else if (p.expired) add('owner_proof', 'warn', `the owner proof expired on ${p.validUntil.slice(0, 10)}`, 'owner proof anchors', { label: 'VAA', url: explorer(p.vaaTx) });
  else add('owner_proof', 'pass', `a verified adult controls the owner account (VRA and VAA anchors, valid until ${p.validUntil.slice(0, 10)})`, 'owner proof anchors', { label: 'VAA', url: explorer(p.vaaTx) });

  // 6. contract decision
  if (!f.task) add('contract_decision', 'not_applicable', 'no task given, so there is no contract decision to read; ask with ?task=<id>', 'qhands_policy view_task');
  else {
    const c = f.task.contract;
    if (c.read === 'unreadable') add('contract_decision', 'not_checked', `the policy contract could not be read (${c.why.slice(0, 80)})`, 'qhands_policy view_task');
    else if (c.read === 'none') add('contract_decision', 'warn', 'this task is not on a policy contract (no policy task id)', 'qhands_policy view_task');
    else if (c.status === 'Refunded') add('contract_decision', 'fail', 'the contract decided Refunded: a release would be refused (BadStatus)', 'qhands_policy view_task');
    else if (c.status === 'Released') add('contract_decision', 'pass', 'the contract decided Released, after re-reading the worker record and the agent in the registry', 'qhands_policy view_task');
    else if (c.status === 'ProofSubmitted') add('contract_decision', 'pass', 'a proof hash is recorded; the contract will re-read the worker record and the registry at attest_release', 'qhands_policy view_task');
    else if (f.task.deadlineMs < f.nowMs) add('contract_decision', 'warn', `contract state ${c.status}, and the deadline has passed: expired, not released`, 'qhands_policy view_task');
    else add('contract_decision', 'warn', `contract state ${c.status}: no proof has been submitted yet`, 'qhands_policy view_task');
  }
  return out;
}

export function buildVerdict(f: VerdictFacts): Verdict {
  const checks = runChecks(f);
  const d = decide(checks);
  const net: Network = f.network ?? 'testnet';
  const labels: string[] = net === 'mainnet' ? ['mainnet (read-only)'] : ['testnet', 'EUDemo test token'];
  if (f.worker?.demoRecord) labels.push('TEAM DEMO worker record');
  if (f.task) labels.push('team-run agent' + (f.token === '1716' ? ' 1716' : ''));
  return {
    verdict: d.verdict,
    subject: { kind: f.task ? 'task' : 'agent', agentToken: f.token, badgeAddress: f.badgeAddress, ...(f.task ? { taskId: f.task.id, policyTaskId: f.task.policyTaskId, worker: f.task.workerAccount } : {}) },
    checks, coverage: coverageOf(checks), reasons: d.reasons, labels, failClosed: true, at: new Date(f.nowMs).toISOString(), network: net === 'mainnet' ? 'concordium-mainnet' : 'concordium-testnet',
  };
}
