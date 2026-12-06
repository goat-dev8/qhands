import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { REPO_ROOT, safeErr } from '@qhands/chain';
import { createMcpServer, type McpDeps } from './server.js';
import type { TaskLike } from './format.js';

/**
 * A2A (Agent2Agent protocol) endpoint for agent 1716, JSON-RPC 2.0 binding (https://a2a-protocol.org/latest/specification/).
 * Skills: hire_human, hire_agent (plus task_status, approve, reject so a hire can be finished by the same caller).
 * Every skill runs through the SAME tool handlers as the MCP server (in-process MCP client), so input limits, the owner-consent cap,
 * the badge checks and the hire_agent spend guard are the MCP ones, not a copy. On top of that the A2A door has its own per-caller
 * rate limit and a daily cap on hire_human. Methods: message/send and tasks/get (spec 0.3 names) and SendMessage / GetTask (spec 1.0 names).
 * Testnet only; the agent is the team's agent 1716 and acts for its owner exactly as it does over MCP.
 */

export type ToolResult = { isError: boolean; text: string; structured?: Record<string, unknown> };
export type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolResult>;

/** The MCP server and a client wired together in memory: one place where the tool code lives. */
export async function createInProcessMcp(d: McpDeps) {
  const { server, stopDrivers } = createMcpServer(d);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'qhands-a2a-door', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const callTool: CallTool = async (name, args) => {
    try {
      const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content?: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown> };
      return { isError: !!r.isError, text: (r.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n'), ...(r.structuredContent ? { structured: r.structuredContent } : {}) };
    } catch (e) { return { isError: true, text: safeErr(e) }; } // input schema violations arrive as thrown protocol errors
  };
  return { callTool, close: async () => { stopDrivers(); await client.close(); await server.close(); } };
}

export const SKILLS = [
  { id: 'hire_human', name: 'Hire a verified human', description: 'Post a physical-world task (go to a place, take a photo showing a one-time nonce word, answer a question). The wage in EUDemo (test token) is locked on Concordium testnet in a 5-key threshold-4 escrow created when a worker accepts. Returns the task id and links; follow it with tasks/get.', tags: ['hire', 'human', 'escrow', 'concordium', 'testnet'],
    examples: ['{"skill":"hire_human","input":{"question":"Is the cafe open?","place":{"lat":55.6761,"lon":12.5683,"label":"Cafe Ruby"},"radius_m":300,"wage_eudemo":1.5,"deadline_minutes":120}}'] },
  { id: 'hire_agent', name: 'Hire worker agent 1722 over x402', description: 'Agent 1716 hires the team worker agent 1722 to check that a public document has the given sha256, paid over x402 in EUDemo on Concordium testnet after both sides check each other\'s badge. Capped price and a daily limit.', tags: ['hire', 'agent', 'x402', 'concordium', 'testnet'],
    examples: ['{"skill":"hire_agent","input":{"document_url":"https://qhands.vercel.app/.well-known/agent-card.json","expected_sha256":"<64 hex>","max_price_eudemo":0.2}}'] },
  { id: 'task_status', name: 'Task status', description: 'State of a QHands task with explorer links (also available as tasks/get).', tags: ['status'], examples: ['{"skill":"task_status","input":{"task_id":"T-..."}}'] },
  { id: 'approve', name: 'Approve and pay', description: 'Approve the proof of a task you posted; the wage is then released on chain.', tags: ['approve', 'release'], examples: ['{"skill":"approve","input":{"task_id":"T-..."}}'] },
  { id: 'reject', name: 'Reject the proof', description: 'Reject the proof with a reason; the wage stays locked and an arbiter decides.', tags: ['reject', 'dispute'], examples: ['{"skill":"reject","input":{"task_id":"T-...","reason":"..."}}'] },
] as const;
const SKILL_IDS: readonly string[] = SKILLS.map(s => s.id);

export function a2aAgentCard(urls: { api: string; web: string }) {
  const rpc = `${urls.api}/a2a`;
  return {
    protocolVersion: '0.3.0', name: 'QHands (agent 1716)',
    description: 'Accountable hands for AI agents. Hire a verified human for a physical-world check (the wage is locked on Concordium TESTNET in escrow and released only after an on-chain check), or hire worker agent 1722 over x402. Testnet only, EUDemo is a test token, no outside users yet.',
    url: rpc, preferredTransport: 'JSONRPC',
    supportedInterfaces: [{ url: rpc, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }, { url: rpc, protocolBinding: 'JSONRPC', protocolVersion: '0.3' }],
    additionalInterfaces: [{ url: rpc, transport: 'JSONRPC' }],
    provider: { organization: 'QHands', url: urls.web },
    version: '0.1.0', documentationUrl: `${urls.web}/SKILL.md`,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    defaultInputModes: ['application/json', 'text/plain'], defaultOutputModes: ['application/json', 'text/plain'],
    skills: SKILLS.map(s => ({ ...s, inputModes: ['application/json'], outputModes: ['application/json', 'text/plain'] })),
    identity: { standard: 'CIS-8004', network: 'concordium-testnet', agentToken: '1716', card: `${urls.web}/.well-known/agent-card.json` },
    limits: 'Public, no authentication, testnet only. Per-caller rate limit, a daily cap on hire_human and hire_agent, wage at most 10 EUDemo, hire_agent price capped. A wage above the owner-consent cap answers input-required with the exact question the owner must approve.',
  };
}

// ------------------------------------------------------------------ rate limits
export class A2aLimits {
  private hits = new Map<string, number[]>(); private day = { key: '', human: 0 };
  constructor(private o: { perMinute: number; hirePerHourPerCaller: number; hireHumanPerDay: number; now?: () => number }) {}
  private now() { return (this.o.now ?? Date.now)(); }
  /** One request from a caller. Returns a refusal text or null. */
  request(caller: string): string | null {
    const t = this.now(); const arr = (this.hits.get('r:' + caller) ?? []).filter(x => t - x < 60_000);
    if (arr.length >= this.o.perMinute) { this.hits.set('r:' + caller, arr); return `rate limit: at most ${this.o.perMinute} A2A requests per minute per caller`; }
    arr.push(t); this.hits.set('r:' + caller, arr);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some(x => t - x < 3_600_000)) this.hits.delete(k);
    return null;
  }
  /** A spending skill. Returns a refusal text or null; counts only when allowed. */
  spend(caller: string, skill: 'hire_human' | 'hire_agent'): string | null {
    const t = this.now(); const k = 'h:' + caller; const arr = (this.hits.get(k) ?? []).filter(x => t - x < 3_600_000);
    if (arr.length >= this.o.hirePerHourPerCaller) { this.hits.set(k, arr); return `limit: at most ${this.o.hirePerHourPerCaller} hires per hour per caller over A2A`; }
    if (skill === 'hire_human') {
      const today = new Date(t).toISOString().slice(0, 10); if (this.day.key !== today) this.day = { key: today, human: 0 };
      if (this.day.human >= this.o.hireHumanPerDay) return `limit: the hosted agent posts at most ${this.o.hireHumanPerDay} A2A hire_human tasks per UTC day (testnet spend guard); resets 00:00 UTC`;
      this.day.human++;
    }
    arr.push(t); this.hits.set(k, arr); return null;
  }
}

// ------------------------------------------------------------------ protocol
const ERR = { parse: -32700, invalid: -32600, method: -32601, params: -32602, internal: -32603, notFound: -32001, notCancelable: -32002, unsupported: -32004 } as const;
class RpcError extends Error { constructor(public code: number, message: string, public data?: unknown) { super(message); } }
type Flavor = '0.3' | '1.0';
const STATE: Record<Flavor, Record<string, string>> = {
  '0.3': { working: 'working', completed: 'completed', failed: 'failed', input: 'input-required', canceled: 'canceled', rejected: 'rejected' },
  '1.0': { working: 'TASK_STATE_WORKING', completed: 'TASK_STATE_COMPLETED', failed: 'TASK_STATE_FAILED', input: 'TASK_STATE_INPUT_REQUIRED', canceled: 'TASK_STATE_CANCELED', rejected: 'TASK_STATE_REJECTED' },
};
const NEXT_HINT: Record<string, string> = { proof_submitted: 'A sealed proof arrived: send skill approve or reject with this task id.', released: 'Wage released and the receipt anchored on chain.' };
const qhandsState = (s: string): string => ({ released: 'completed', refunded: 'failed', cancelled: 'canceled', proof_submitted: 'input' } as Record<string, string>)[s] ?? 'working';

export interface A2aDeps {
  callTool: CallTool;
  /** public read of a QHands task (GET /tasks/:id); null when unknown */
  getTask(id: string): Promise<TaskLike | null>;
  urls: { api: string; web: string };
  /** fixed target of the hire_agent skill: the team worker agent */
  worker?: { endpoint: string; token: string };
  limits?: A2aLimits;
  /** path of SKILL.md (default: apps/web/public/SKILL.md of the repository) */
  skillFile?: string;
}

type Snapshot = { id: string; contextId: string; state: string; text: string; data?: Record<string, unknown>; at: string };

export function createA2a(d: A2aDeps) {
  const limits = d.limits ?? new A2aLimits({ perMinute: Number(process.env.QHANDS_A2A_PER_MINUTE ?? 20), hirePerHourPerCaller: Number(process.env.QHANDS_A2A_HIRES_PER_HOUR ?? 6), hireHumanPerDay: Number(process.env.QHANDS_A2A_HIRE_HUMAN_PER_DAY ?? 20) });
  const own = new Map<string, Snapshot>(); // tasks created by this door that are not QHands tasks (hire_agent), bounded
  const remember = (s: Snapshot) => { own.set(s.id, s); while (own.size > 500) own.delete(own.keys().next().value!); };
  const card = () => a2aAgentCard(d.urls);

  const taskObj = (f: Flavor, s: Snapshot, history?: unknown[]) => {
    const parts = (f === '0.3' ? [{ kind: 'text', text: s.text }] : [{ text: s.text }]);
    const dataPart = s.data ? (f === '0.3' ? [{ kind: 'data', data: s.data }] : [{ data: s.data }]) : [];
    const status = { state: STATE[f][s.state] ?? s.state, timestamp: s.at, message: msgObj(f, s.text) };
    const base = { id: s.id, contextId: s.contextId, status, artifacts: [{ artifactId: `${s.id}-result`, name: 'result', parts: [...parts, ...dataPart] }], ...(history ? { history } : {}) };
    return f === '0.3' ? { kind: 'task', ...base } : base;
  };
  const msgObj = (f: Flavor, text: string) => f === '0.3'
    ? { kind: 'message', messageId: randomBytes(8).toString('hex'), role: 'agent', parts: [{ kind: 'text', text }] }
    : { messageId: randomBytes(8).toString('hex'), role: 'ROLE_AGENT', parts: [{ text }] };
  const wrap = (f: Flavor, kind: 'task' | 'message', obj: unknown) => (f === '0.3' ? obj : { [kind]: obj });

  const links = (id: string) => ({ taskPage: `${d.urls.web}/proof/${id}`, proofJson: `${d.urls.api}/proof/${id}`, task: `${d.urls.api}/tasks/${id}`, events: `${d.urls.api}/tasks/${id}/events` });

  /** Reads the skill and its input from the message: data part {skill, input}, or message.metadata.skillId + a data part, or a JSON text part. */
  function parseMessage(params: Record<string, unknown>): { skill?: string; input: Record<string, unknown>; text: string } {
    const msg = params.message as Record<string, unknown> | undefined;
    if (!msg || typeof msg !== 'object' || !Array.isArray(msg.parts) || msg.parts.length === 0) throw new RpcError(ERR.params, 'Invalid parameters', [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.parts', description: 'At least one part is required' }] }]);
    const role = String(msg.role ?? 'user'); if (!/^(user|ROLE_USER)$/.test(role)) throw new RpcError(ERR.params, 'Invalid parameters', [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.role', description: 'role must be user' }] }]);
    let text = ''; let obj: Record<string, unknown> | undefined;
    for (const p of msg.parts as Array<Record<string, unknown>>) {
      if (p && typeof p.data === 'object' && p.data && !Array.isArray(p.data)) obj ??= p.data as Record<string, unknown>;
      else if (p && typeof p.text === 'string') { text += (text ? '\n' : '') + p.text; if (!obj) { try { const j = JSON.parse(p.text); if (j && typeof j === 'object' && !Array.isArray(j)) obj = j; } catch { /* plain text */ } } }
    }
    const meta = { ...((params.metadata as Record<string, unknown>) ?? {}), ...((msg.metadata as Record<string, unknown>) ?? {}) };
    const skill = (typeof obj?.skill === 'string' ? obj.skill : undefined) ?? (typeof meta.skillId === 'string' ? meta.skillId : typeof meta.skill === 'string' ? meta.skill : undefined);
    let input: Record<string, unknown> = {};
    if (obj) { const { skill: _s, input: inp, ...rest } = obj; input = inp && typeof inp === 'object' && !Array.isArray(inp) ? inp as Record<string, unknown> : rest; }
    return { skill, input, text };
  }

  async function runSkill(f: Flavor, skill: string, input: Record<string, unknown>, caller: string): Promise<{ kind: 'task' | 'message'; obj: unknown }> {
    const nowIso = new Date().toISOString();
    const done = (id: string, state: string, text: string, data?: Record<string, unknown>) => { const s: Snapshot = { id, contextId: id, state, text, data, at: nowIso }; remember(s); return { kind: 'task' as const, obj: taskObj(f, s) }; };
    if (skill === 'hire_human' || skill === 'hire_agent') {
      const refused = limits.spend(caller, skill); if (refused) return done('A2A-' + randomBytes(5).toString('hex'), 'failed', `Nothing was posted or paid. ${refused}`, { error: 'rate_limited' });
    }
    if (skill === 'hire_human') {
      const r = await d.callTool('hire_human', input);
      if (r.isError) return done('A2A-' + randomBytes(5).toString('hex'), 'failed', `Not posted: ${r.text}`, { error: r.structured?.error ?? 'refused' });
      if (r.structured?.consent_required) return done('A2A-' + randomBytes(5).toString('hex'), 'input', r.text, { consent: r.structured });
      const id = String(r.structured?.taskId ?? ''); const status = String(r.structured?.status ?? 'posted');
      return done(id, qhandsState(status), r.text, { taskId: id, status, escrow: 'created and funded after a worker accepts (5 keys, threshold 4); read it with tasks/get', links: links(id), network: 'Concordium testnet (EUDemo is a test token)' });
    }
    if (skill === 'hire_agent') {
      if (!d.worker) return done('A2A-' + randomBytes(5).toString('hex'), 'failed', 'hire_agent is not configured on this instance.', { error: 'not_configured' });
      if ((input.endpoint && input.endpoint !== d.worker.endpoint) || (input.worker_token && String(input.worker_token) !== d.worker.token)) return done('A2A-' + randomBytes(5).toString('hex'), 'failed', `This A2A skill hires worker agent ${d.worker.token} only (${d.worker.endpoint}). Use the MCP tool hire_agent to hire another agent.`, { error: 'fixed_worker' });
      const r = await d.callTool('hire_agent', { ...input, endpoint: d.worker.endpoint, worker_token: d.worker.token });
      const id = 'A2A-' + randomBytes(5).toString('hex');
      if (r.structured?.consent_required) return done(id, 'input', r.text, { consent: r.structured });
      if (r.isError) return done(id, 'failed', r.text, { status: r.structured?.status ?? 'refused', ...(r.structured ?? {}) });
      return done(id, 'completed', r.text, { ...(r.structured ?? {}), network: 'Concordium testnet (EUDemo is a test token)' });
    }
    if (skill === 'task_status' || skill === 'approve' || skill === 'reject') {
      const tid = typeof input.task_id === 'string' ? input.task_id : ''; if (!/^T-[0-9a-f]{6,32}$/.test(tid)) throw new RpcError(ERR.params, 'Invalid parameters', [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'input.task_id', description: 'a QHands task id such as T-0123456789 is required' }] }]);
      if (skill === 'task_status') return { kind: 'task', obj: await getTaskObj(f, tid) };
      const r = await d.callTool(skill, input);
      if (r.isError) return done(tid, 'failed', r.text, { error: r.structured?.error ?? 'refused' });
      return { kind: 'task', obj: await getTaskObj(f, tid) };
    }
    throw new RpcError(ERR.params, 'Invalid parameters', [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'skill', description: `unknown skill; use one of ${SKILL_IDS.join(', ')}` }] }]);
  }

  async function getTaskObj(f: Flavor, id: string) {
    const mine = own.get(id); if (mine) return taskObj(f, mine);
    if (!/^T-[0-9a-f]{6,32}$/.test(id)) throw new RpcError(ERR.notFound, 'Task not found');
    const t = await d.getTask(id).catch(() => null); if (!t) throw new RpcError(ERR.notFound, 'Task not found');
    const txs = Object.fromEntries(Object.entries(t.txs ?? {}).filter(([, v]) => v).map(([k, v]) => [k, v!.explorer]));
    const text = [`Task ${t.id}: ${t.status.toUpperCase()}. ${NEXT_HINT[t.status] ?? ''}`.trim(), `Question: ${t.question}`, `Wage: ${t.wage}`, ...(t.escrowAccount ? [`Escrow account (${t.custody?.version === 2 ? '5 keys, threshold 4' : '4 keys, threshold 3'}): ${t.escrowAccount}`] : []), ...Object.entries(txs).map(([k, v]) => `${k}: ${v}`), 'Network: Concordium TESTNET. EUDemo is a test token.'].join('\n');
    return taskObj(f, { id: t.id, contextId: t.id, state: qhandsState(t.status), text, at: new Date().toISOString(), data: { taskId: t.id, status: t.status, escrowAccount: t.escrowAccount, transactions: txs, links: links(t.id) } });
  }

  async function dispatch(req: Record<string, unknown>, caller: string): Promise<unknown> {
    const method = String(req.method ?? ''); const params = (req.params && typeof req.params === 'object' ? req.params : {}) as Record<string, unknown>;
    const f: Flavor = /^[A-Z]/.test(method) ? '1.0' : '0.3';
    switch (method) {
      case 'message/send': case 'SendMessage': {
        const { skill, input } = parseMessage(params);
        if (!skill) {
          // no skill named: answer with a plain agent message that says how to call (a valid A2A response)
          return wrap(f, 'message', msgObj(f, `QHands (agent 1716, Concordium testnet). Send a data part such as {"skill":"hire_human","input":{...}}. Skills: ${SKILL_IDS.join(', ')}. Details: ${d.urls.web}/SKILL.md`));
        }
        const r = await runSkill(f, skill, input, caller); return wrap(f, r.kind, r.obj);
      }
      case 'tasks/get': case 'GetTask': {
        const id = typeof params.id === 'string' ? params.id : ''; if (!id) throw new RpcError(ERR.params, 'Invalid parameters', [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'id', description: 'task id required' }] }]);
        return await getTaskObj(f, id);
      }
      case 'tasks/cancel': case 'CancelTask': throw new RpcError(ERR.notCancelable, 'Task cannot be canceled: a posted wage is only returned by the escrow rules (reject, deadline refund).');
      case 'message/stream': case 'SendStreamingMessage': case 'tasks/resubscribe': case 'SubscribeToTask': throw new RpcError(ERR.unsupported, 'Streaming is not supported; poll tasks/get.');
      case 'agent/getAuthenticatedExtendedCard': case 'GetExtendedAgentCard': throw new RpcError(-32007, 'Authenticated Extended Card is not configured');
      default: throw new RpcError(ERR.method, 'Method not found');
    }
  }

  const app = new Hono();
  // SKILL.md: one file, served by the web app (static) and by this API
  app.get('/SKILL.md', c => { const f = d.skillFile ?? resolve(REPO_ROOT, 'apps/web/public/SKILL.md'); return existsSync(f) ? c.body(readFileSync(f, 'utf8'), 200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'public, max-age=300' }) : c.json({ error: 'not_found' }, 404); });
  const cardHandler = (c: { json: (o: unknown, s?: number, h?: Record<string, string>) => Response }) => c.json(card(), 200, { 'Cache-Control': 'public, max-age=300' });
  app.get('/.well-known/agent-card.json', cardHandler as never);
  app.get('/a2a/agent-card.json', cardHandler as never);
  app.get('/a2a', cardHandler as never);
  app.post('/a2a', async c => {
    const caller = (c.req.header('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'direct';
    const rpcFail = (id: unknown, code: number, message: string, data?: unknown) => c.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
    const limited = limits.request(caller); if (limited) return c.json({ jsonrpc: '2.0', id: null, error: { code: ERR.internal, message: limited, data: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'RATE_LIMITED', domain: 'qhands' }] } }, 429, { 'Retry-After': '60' });
    const raw = await c.req.text(); if (raw.length > 64_000) return rpcFail(null, ERR.invalid, 'Request payload validation error');
    let req: unknown; try { req = JSON.parse(raw); } catch { return rpcFail(null, ERR.parse, 'Invalid JSON payload'); }
    if (!req || typeof req !== 'object' || Array.isArray(req) || (req as Record<string, unknown>).jsonrpc !== '2.0' || typeof (req as Record<string, unknown>).method !== 'string') return rpcFail((req as Record<string, unknown>)?.id, ERR.invalid, 'Request payload validation error');
    const r = req as Record<string, unknown>;
    try { return c.json({ jsonrpc: '2.0', id: r.id ?? null, result: await dispatch(r, caller) }); }
    catch (e) { if (e instanceof RpcError) return rpcFail(r.id, e.code, e.message, e.data); return rpcFail(r.id, ERR.internal, 'Internal error: ' + safeErr(e)); }
  });
  return { app, card, limits };
}
