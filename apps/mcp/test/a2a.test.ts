import { describe, it, expect } from 'vitest';
import { newEdKey, signDigestHex, signControl, localKeySigner } from '@qhands/chain';
import { generateHybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, AgentSide, DevVerifier } from '@qhands/api';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from '../../api/test/fake-chain.js';
import { createA2a, createInProcessMcp, A2aLimits, a2aAgentCard, type CallTool } from '../src/a2a.js';

const urls = { api: 'https://api.test', web: 'https://web.test' };
const rpc = (app: { request: (u: string, i?: RequestInit) => Response | Promise<Response> }, body: unknown, ip = '1.1.1.1') => Promise.resolve(app.request('/a2a', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) })).then(async r => ({ status: r.status, body: await r.json() as any }));
const send = (method: string, data: unknown, id: unknown = 1) => ({ jsonrpc: '2.0', id, method, params: { message: { role: method === 'SendMessage' ? 'ROLE_USER' : 'user', messageId: 'm1', parts: [method === 'SendMessage' ? { data } : { kind: 'data', data }] } } });
const okTool = (structured: Record<string, unknown>, text = 'ok'): CallTool => async () => ({ isError: false, text, structured });
const mk = (callTool: CallTool, over: Partial<Parameters<typeof createA2a>[0]> = {}) => createA2a({ callTool, urls, getTask: async () => null, worker: { endpoint: 'https://api.test/x402/worker', token: '1722' }, ...over });
const hireArgs = { question: 'Is the cafe open?', place: { lat: 55.6761, lon: 12.5683, label: 'Cafe' }, radius_m: 300, wage_eudemo: 1.5, deadline_minutes: 120 };

describe('A2A agent card', () => {
  it('is served at the well-known path and at /a2a, lists both skills and the JSON-RPC interface', async () => {
    const { app } = mk(okTool({}));
    for (const p of ['/.well-known/agent-card.json', '/a2a/agent-card.json', '/a2a']) {
      const c = await (await app.request(p)).json() as any;
      expect(c.name).toMatch(/QHands/); expect(c.url).toBe('https://api.test/a2a'); expect(c.preferredTransport).toBe('JSONRPC');
      expect(c.supportedInterfaces[0]).toMatchObject({ protocolBinding: 'JSONRPC', url: 'https://api.test/a2a' });
      expect(c.skills.map((s: any) => s.id)).toEqual(expect.arrayContaining(['hire_human', 'hire_agent']));
      expect(c.capabilities.streaming).toBe(false); expect(JSON.stringify(c)).toMatch(/testnet/i);
    }
  });
  it('card data stays free of secrets and rival names', () => { const s = JSON.stringify(a2aAgentCard(urls)); expect(s).not.toMatch(/secret|private|hmac/i); });
});

describe('A2A JSON-RPC', () => {
  it('message/send hire_human returns a working task named by the QHands task id, with links', async () => {
    let seen: any; const { app } = mk(async (n, a) => { seen = { n, a }; return { isError: false, text: 'Task T-0123456789: POSTED', structured: { taskId: 'T-0123456789', status: 'posted' } }; });
    const r = await rpc(app, send('message/send', { skill: 'hire_human', input: hireArgs }));
    expect(r.body.jsonrpc).toBe('2.0'); expect(r.body.id).toBe(1);
    expect(r.body.result).toMatchObject({ kind: 'task', id: 'T-0123456789', status: { state: 'working' } });
    expect(seen).toEqual({ n: 'hire_human', a: hireArgs });
    const data = r.body.result.artifacts[0].parts.find((p: any) => p.kind === 'data').data;
    expect(data.links.taskPage).toBe('https://web.test/proof/T-0123456789'); expect(data.escrow).toMatch(/after a worker accepts/);
  });
  it('spec 1.0 naming: SendMessage returns {task} with TASK_STATE_*', async () => {
    const { app } = mk(okTool({ taskId: 'T-0123456789', status: 'posted' }));
    const r = await rpc(app, send('SendMessage', { skill: 'hire_human', input: hireArgs }));
    expect(r.body.result.task.status.state).toBe('TASK_STATE_WORKING'); expect(r.body.result.task.kind).toBeUndefined();
  });
  it('hire_agent hires the fixed worker 1722 and completes with the payment', async () => {
    let seen: any; const { app } = mk(async (n, a) => { seen = { n, a }; return { isError: false, text: 'Paid and delivered.', structured: { status: 'paid', tx: 'b'.repeat(64), explorer: 'https://x/' + 'b'.repeat(64), attestationOk: true } }; });
    const r = await rpc(app, send('message/send', { skill: 'hire_agent', input: { document_url: 'https://a.test/d', expected_sha256: 'a'.repeat(64), max_price_eudemo: 0.2 } }));
    expect(r.body.result.status.state).toBe('completed'); expect(seen.a).toMatchObject({ endpoint: 'https://api.test/x402/worker', worker_token: '1722', max_price_eudemo: 0.2 });
    const id = r.body.result.id; expect(id).toMatch(/^A2A-/);
    const g = await rpc(app, { jsonrpc: '2.0', id: 2, method: 'tasks/get', params: { id } }); expect(g.body.result.status.state).toBe('completed');
  });
  it('hire_agent refuses to retarget another agent', async () => {
    let called = false; const { app } = mk(async () => { called = true; return { isError: false, text: '' }; });
    const r = await rpc(app, send('message/send', { skill: 'hire_agent', input: { worker_token: '9999', document_url: 'https://a.test/d', expected_sha256: 'a'.repeat(64), max_price_eudemo: 0.2 } }));
    expect(r.body.result.status.state).toBe('failed'); expect(called).toBe(false);
  });
  it('a refused hire is a failed task with the reason, and consent_required is input-required', async () => {
    const a = mk(async () => ({ isError: true, text: 'Cannot post: this agent has no valid Concordium badge.' }));
    expect((await rpc(a.app, send('message/send', { skill: 'hire_human', input: hireArgs }))).body.result.status.state).toBe('failed');
    const b = mk(okTool({ consent_required: true, question: { v: 1 } }, 'consent_required: approve this'));
    const r = await rpc(b.app, send('message/send', { skill: 'hire_human', input: { ...hireArgs, wage_eudemo: 5 } }));
    expect(r.body.result.status.state).toBe('input-required');
  });
  it('tasks/get reads the live QHands task and maps its state', async () => {
    const t = { id: 'T-0123456789', status: 'proof_submitted', question: 'q', wage: '1.5 EUDemo', escrowAccount: '3abc', custody: { version: 2 }, txs: { fund: { hash: 'h', explorer: 'https://ccdexplorer.io/testnet/transaction/h' }, release: null } } as any;
    const { app } = mk(okTool({}), { getTask: async id => (id === t.id ? t : null) });
    const g = await rpc(app, { jsonrpc: '2.0', id: 'x', method: 'tasks/get', params: { id: t.id } });
    expect(g.body.result.status.state).toBe('input-required'); expect(JSON.stringify(g.body.result)).toContain('5 keys, threshold 4');
    const miss = await rpc(app, { jsonrpc: '2.0', id: 3, method: 'tasks/get', params: { id: 'T-ffffffffff' } }); expect(miss.body.error.code).toBe(-32001);
    expect((await rpc(app, { jsonrpc: '2.0', id: 3, method: 'GetTask', params: { id: t.id } })).body.result.status.state).toBe('TASK_STATE_INPUT_REQUIRED');
  });
  it('JSON-RPC errors: parse, invalid request, unknown method, bad params, unsupported streaming, batch', async () => {
    const { app } = mk(okTool({}));
    expect((await rpc(app, '{nope')).body.error.code).toBe(-32700);
    expect((await rpc(app, { id: 1, method: 'x' })).body.error.code).toBe(-32600);
    expect((await rpc(app, [{ jsonrpc: '2.0', id: 1, method: 'tasks/get' }])).body.error.code).toBe(-32600);
    expect((await rpc(app, { jsonrpc: '2.0', id: 1, method: 'nope' })).body.error.code).toBe(-32601);
    expect((await rpc(app, { jsonrpc: '2.0', id: 1, method: 'message/send', params: {} })).body.error.code).toBe(-32602);
    expect((await rpc(app, send('message/send', { skill: 'bogus', input: {} }))).body.error.code).toBe(-32602);
    expect((await rpc(app, { jsonrpc: '2.0', id: 1, method: 'message/stream', params: {} })).body.error.code).toBe(-32004);
    expect((await rpc(app, { jsonrpc: '2.0', id: 1, method: 'tasks/cancel', params: { id: 'T-0123456789' } })).body.error.code).toBe(-32002);
    expect((await rpc(app, send('message/send', { skill: 'task_status', input: { task_id: 'nope' } }))).body.error.code).toBe(-32602);
  });
  it('a message without a skill gets a plain agent message that says how to call', async () => {
    const { app } = mk(okTool({}));
    const r = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { role: 'user', messageId: 'm', parts: [{ kind: 'text', text: 'hello' }] } } });
    expect(r.body.result.kind).toBe('message'); expect(r.body.result.parts[0].text).toMatch(/hire_human/);
  });
  it('a JSON text part carries the skill too', async () => {
    const { app } = mk(okTool({ taskId: 'T-0123456789', status: 'posted' }));
    const r = await rpc(app, { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { role: 'user', messageId: 'm', parts: [{ kind: 'text', text: JSON.stringify({ skill: 'hire_human', input: hireArgs }) }] } } });
    expect(r.body.result.status.state).toBe('working');
  });
});

describe('A2A limits (on top of the MCP ones)', () => {
  it('rate limits requests per caller with HTTP 429', async () => {
    const { app } = createA2a({ callTool: okTool({}), urls, getTask: async () => null, limits: new A2aLimits({ perMinute: 2, hirePerHourPerCaller: 5, hireHumanPerDay: 5 }) });
    const m = { jsonrpc: '2.0', id: 1, method: 'tasks/get', params: { id: 'T-ffffffffff' } };
    expect((await rpc(app, m)).status).toBe(200); expect((await rpc(app, m)).status).toBe(200);
    expect((await rpc(app, m)).status).toBe(429); expect((await rpc(app, m, '2.2.2.2')).status).toBe(200);
  });
  it('caps hires per caller per hour and hire_human per UTC day; a refused spend never reaches the tool', async () => {
    let calls = 0; const { app } = createA2a({ callTool: async () => { calls++; return { isError: false, text: '', structured: { taskId: 'T-0123456789', status: 'posted' } }; }, urls, getTask: async () => null, limits: new A2aLimits({ perMinute: 100, hirePerHourPerCaller: 2, hireHumanPerDay: 3 }) });
    const hire = (ip: string) => rpc(app, send('message/send', { skill: 'hire_human', input: hireArgs }), ip);
    expect((await hire('a')).body.result.status.state).toBe('working'); expect((await hire('a')).body.result.status.state).toBe('working');
    const third = await hire('a'); expect(third.body.result.status.state).toBe('failed'); expect(JSON.stringify(third.body)).toMatch(/per hour/); expect(calls).toBe(2);
    expect((await hire('b')).body.result.status.state).toBe('working');
    const day = await hire('c'); expect(JSON.stringify(day.body)).toMatch(/per UTC day/); expect(calls).toBe(3);
  });
  it('the daily cap resets on the next UTC day', () => {
    let t = Date.parse('2026-12-06T10:00:00Z'); const l = new A2aLimits({ perMinute: 9, hirePerHourPerCaller: 9, hireHumanPerDay: 1, now: () => t });
    expect(l.spend('x', 'hire_human')).toBeNull(); expect(l.spend('y', 'hire_human')).toMatch(/per UTC day/); t = Date.parse('2026-12-07T00:00:01Z'); expect(l.spend('y', 'hire_human')).toBeNull();
  });
});

describe('A2A through the real MCP tool code (in-process, fake chain)', () => {
  async function real(badge: 'valid' | 'invalid' = 'valid') {
    const chain = new FakeChain(); const fundingKey = newEdKey(); chain.fundingKeys.set(ADDR.agent, fundingKey.publicKey); chain.listed.add(ADDR.agent);
    const hands = new Hands({ book: new TaskBook(':memory:'), chain, registry: { checkBadge: t => fakeRegistry({ '7002': badge }).checkBadge(t) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: fakeVerifier(chain).core, cfg: { requireAgentAccountMatchesRegistry: false } });
    const http = new HandsHttp(createApp(hands));
    const agent = new AgentSide(http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, fundingKey.signingKey), control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, fundingKey.signingKey)]) as never } }, (() => ({ ok: true })) as never);
    const mcp = await createInProcessMcp({ agent, http, pollMs: 40, releaseWaitMs: 2000 });
    const a2a = createA2a({ callTool: mcp.callTool, urls, getTask: async id => { const r = await http.call('GET', '/tasks/' + id).catch(() => null) as any; return r?.task ?? null; } });
    return { a2a, mcp, hands };
  }
  it('hire_human posts a real task and tasks/get sees it', async () => {
    const t = await real(); const r = await rpc(t.a2a.app, send('message/send', { skill: 'hire_human', input: hireArgs }));
    expect(r.body.result.status.state, JSON.stringify(r.body)).toBe('working'); const id = r.body.result.id; expect(id).toMatch(/^T-/);
    expect(t.hands.taskRow(id).question).toBe(hireArgs.question);
    const g = await rpc(t.a2a.app, { jsonrpc: '2.0', id: 2, method: 'tasks/get', params: { id } }); expect(g.body.result.id).toBe(id); expect(g.body.result.status.state).toBe('working');
    await t.mcp.close();
  });
  it('the MCP input limits apply: a wage above 10 is refused before anything is posted', async () => {
    const t = await real(); const r = await rpc(t.a2a.app, send('message/send', { skill: 'hire_human', input: { ...hireArgs, wage_eudemo: 50 } }));
    expect(r.body.result.status.state).toBe('failed'); expect(JSON.stringify(r.body)).toMatch(/Cannot|too_big|10|less/i); await t.mcp.close();
  });
  it('an invalid badge is refused with the MCP wording', async () => {
    const t = await real('invalid'); const r = await rpc(t.a2a.app, send('message/send', { skill: 'hire_human', input: hireArgs }));
    expect(r.body.result.status.state).toBe('failed'); expect(JSON.stringify(r.body)).toMatch(/no valid Concordium badge/); await t.mcp.close();
  });
});

describe('SKILL.md', () => {
  it('is served by the API byte for byte as the web file, and agrees with llms.txt and the code limits', async () => {
    const { readFileSync } = await import('node:fs');
    const web = readFileSync(new URL('../../web/public/SKILL.md', import.meta.url), 'utf8');
    const r = await mk(okTool({})).app.request('/SKILL.md'); expect(r.status).toBe(200); expect(r.headers.get('content-type')).toMatch(/markdown/); expect(await r.text()).toBe(web);
    const llms = readFileSync(new URL('../../web/public/llms.txt', import.meta.url), 'utf8');
    expect(llms).toContain('/SKILL.md'); expect(llms).toContain('/a2a');
    for (const m of ['qhands-api.onrender.com/mcp', 'qhands-api.onrender.com/a2a', '/x402/agent', 'qhands.vercel.app/api']) { expect(web).toContain(m); expect(llms).toContain(m); }
    expect(web).toMatch(/at most \*\*10 EUDemo\*\*/); expect(web).toMatch(/Testnet only/);
    expect(web).not.toMatch(/is published on npm/i);
  });
});
