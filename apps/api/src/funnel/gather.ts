import { tokenAddress, tokenFromAddress, readAgent, fetchCard, checkBadge, DEMO_VAA, withPolicyInstance, viewWorker, viewTask, safeErr } from '@qhands/chain';
import type { Hands } from '../service.js';
import { HandsError } from '../errors.js';
import { buildVerdict, type AgentFacts, type OfficialBadgeAnswer, type OwnerProofFacts, type TaskFacts, type Verdict, type WorkerFacts } from './verdict.js';

/** Owner proof of agent 1716 as recorded in evidence/owner-proof-1716-2026-12-04T22-28Z.json (used only when the API's own table has no row, e.g. a fresh local database). */
export const KNOWN_OWNER_PROOFS: Record<string, OwnerProofFacts> = {
  '1716': { vraTx: '67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45', vaaTx: '791e59ebc02b7707ebed97bb473723bbed82bdef83e930b07943e08479e710fd', validUntil: '2027-03-04T22:28:03.356Z', expired: false },
};

export interface GatherDeps {
  official(addr: string): Promise<OfficialBadgeAnswer>;
  agent(token: string): Promise<AgentFacts>;
  ownerProof(token: string): OwnerProofFacts | null;
  now(): number;
}

const OFFICIAL = 'https://agent-registry-mcp.concordium.com/v1/check-badge/';
const officialCache = new Map<string, { at: number; a: OfficialBadgeAnswer }>();
/** The official endpoint is rate limited: a successful or invalid answer is reused for 60 s; a 429 or an error is never cached as an answer. */
export async function fetchOfficialBadge(addr: string, fetcher: typeof fetch = fetch): Promise<OfficialBadgeAnswer> {
  const c = officialCache.get(addr); if (c && Date.now() - c.at < 60_000) return c.a;
  try {
    const r = await fetcher(`${OFFICIAL}${encodeURIComponent(addr)}?network=testnet`, { signal: AbortSignal.timeout(12_000), headers: { accept: 'application/json' } });
    let json: any; try { json = await r.json(); } catch { json = undefined; }
    const a: OfficialBadgeAnswer = { status: r.status, json };
    if (r.status === 200 || r.status === 404) officialCache.set(addr, { at: Date.now(), a });
    return a;
  } catch (e) { return { error: safeErr(e) }; }
}

export async function readAgentFacts(token: string): Promise<AgentFacts> {
  const rep = await checkBadge(token);
  const reg = await readAgent(token);
  let cardPayTo: string | null = null;
  if (reg.ok && reg.value?.agentUri) { try { const c = await fetchCard(reg.value.agentUri); if (c.status === 200) { const j = JSON.parse(c.body.toString('utf8')); cardPayTo = typeof j?.payment?.payTo === 'string' ? j.payment.payTo : null; } } catch { /* not compared */ } }
  return { state: rep.state, reason: rep.reason, registered: rep.checks.registered, active: rep.checks.active, hashMatchesChain: rep.checks.hashMatchesChain, registryWallet: reg.ok ? reg.value?.agentWallet ?? null : null, cardPayTo, owner: reg.ok ? reg.value?.ownerAccount ?? null : null };
}

export const tokenOf = (raw: string): string => {
  const t = /^\d{1,18}$/.test(raw) ? raw : tokenFromAddress(raw);
  if (!t) throw new HandsError('bad_request', 400, 'Use the decimal registry token id (for example 1716) or the badge address (for example JyP9XHSN14FyNf5JMmunJ).');
  return t;
};

export function realGatherDeps(h: Hands): GatherDeps {
  return {
    official: a => fetchOfficialBadge(a),
    agent: readAgentFacts,
    ownerProof: token => {
      try {
        const r = h.book.db.prepare('SELECT vra_tx, vaa_tx, expires_ms FROM owner_proofs WHERE token = ? ORDER BY at DESC LIMIT 1').get(token) as { vra_tx: string; vaa_tx: string; expires_ms: number } | undefined;
        if (r) return { vraTx: r.vra_tx, vaaTx: r.vaa_tx, validUntil: new Date(r.expires_ms).toISOString(), expired: r.expires_ms <= h.now().getTime() };
      } catch { /* table not created on this instance */ }
      const k = KNOWN_OWNER_PROOFS[token]; return k ? { ...k, expired: Date.parse(k.validUntil) <= h.now().getTime() } : null;
    },
    now: () => h.now().getTime(),
  };
}

/** The verdict for an agent (`agent=`) or a task (`task=`). Never throws for an unreadable dependency: that becomes not_checked. */
export async function verdictFor(h: Hands, g: GatherDeps, q: { agent?: string; task?: string }): Promise<Verdict> {
  if (!q.agent && !q.task) throw new HandsError('bad_request', 400, 'Give ?agent=<token id or badge address> or ?task=<task id>.');
  let token: string; let task: TaskFacts | undefined; let worker: WorkerFacts | undefined;
  if (q.task) {
    if (!/^T-[0-9a-f]{6,16}$/.test(q.task)) throw new HandsError('bad_request', 400, 'A task id looks like T-f73e0c2780.');
    const t = h.taskRow(q.task); token = t.agentToken;
    const inst = h.policy ? (t.policyInstance ?? null) : null;
    let contract: TaskFacts['contract'] = { read: 'none' };
    if (h.policy && t.policyTaskId) {
      try {
        const v = await withPolicyInstance(inst, () => h.policy!.viewTask(t.policyTaskId!));
        contract = v.ok ? { read: 'ok', status: v.value.status, worker: v.value.worker, country: v.value.country, workerToken: v.value.workerToken } : { read: 'unreadable', why: v.reject ?? v.error ?? 'unreadable' };
      } catch (e) { contract = { read: 'unreadable', why: safeErr(e) }; }
    }
    task = { id: t.id, policyTaskId: t.policyTaskId, policyInstance: inst, status: t.status, deadlineMs: Date.parse(t.deadline), workerAccount: t.workerAccount, workerIsAgent: contract.read === 'ok' && !!contract.workerToken, country: t.country, contract };
    if (h.policy && t.workerAccount) {
      try {
        const w = await withPolicyInstance(inst, () => h.policy!.viewWorker(t.workerAccount!));
        worker = w.ok ? { found: true, expiresMs: w.value.expiresMs, residence: w.value.residence, vaaTx: w.value.vaaTx, demoRecord: w.value.vaaTx === DEMO_VAA } : w.reject === 'WorkerNotFound' ? { found: false, reject: w.reject } : { found: false, unreadable: w.reject ?? w.error ?? 'unreadable' };
      } catch (e) { worker = { found: false, unreadable: safeErr(e) }; }
    }
  } else token = tokenOf(q.agent!);
  const [official, agent] = await Promise.all([g.official(tokenAddress(token)), g.agent(token)]);
  return buildVerdict({ token, badgeAddress: tokenAddress(token), official, agent, ownerProof: g.ownerProof(token), task, worker, nowMs: g.now() });
}
void viewWorker; void viewTask;
