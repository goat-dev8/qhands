import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { newEdKey, signDigestHex, signControl, localKeySigner } from '@qhands/chain';
import { generateHybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, AgentSide, WorkerSide, DevVerifier } from '@qhands/api';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from '../../api/test/fake-chain.js';
import { createMcpServer } from '../src/server.js';
import { describeTask, eudemoToMicro, sniffImageMime } from '../src/format.js';

const photo = new Uint8Array(readFileSync(new URL('../../../fixtures/proof-photo.png', import.meta.url)));
const fakeVerifyEscrow = ((prep: any, exp: any) => { for (const r of ['agent', 'worker'] as const) if (exp[r] && prep.publicKeys[r] !== exp[r]) return { ok: false, reason: 'key' }; return { ok: true }; }) as never;

async function rig(badge: 'valid' | 'invalid' | 'unknown' = 'valid', consentRead?: (tx: string) => Promise<import('@qhands/chain').ConsentAnchorRead>) {
  const chain = new FakeChain(); const fundingKey = newEdKey(); chain.fundingKeys.set(ADDR.agent, fundingKey.publicKey); chain.listed.add(ADDR.agent);
  const state: Record<string, 'valid' | 'invalid' | 'unknown'> = { '7002': badge };
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, registry: { checkBadge: t => fakeRegistry(state).checkBadge(t) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: fakeVerifier(chain).core, cfg: { requireAgentAccountMatchesRegistry: false }, ...(consentRead ? { consent: { read: consentRead } } : {}) });
  const http = new HandsHttp(createApp(hands));
  const agent = new AgentSide(http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, fundingKey.signingKey), control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, fundingKey.signingKey)]) as never } }, fakeVerifyEscrow);
  const { server, stopDrivers } = createMcpServer({ agent, http, pollMs: 40, releaseWaitMs: 8000 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const worker = new WorkerSide(http, ADDR.worker, newEdKey(), fakeVerifyEscrow);
  return { client, agent, worker, http, state, chain, stop: async () => { stopDrivers(); await client.close(); } };
}
const txt = (r: any) => (r.content as any[]).filter(c => c.type === 'text').map(c => c.text).join('\n');
const args = { question: 'Is the cafe open?', place: { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' }, radius_m: 300, wage_eudemo: 1.5, deadline_minutes: 120 };

describe('MCP server (in-memory transport, fake chain)', () => {
  it('exposes exactly the five tools with schemas', async () => {
    const t = await rig(); const { tools } = await t.client.listTools();
    expect(tools.map(x => x.name).sort()).toEqual(['approve', 'art12_record', 'hire_human', 'hire_verdict', 'receipt', 'reject', 'task_status', 'who_is_behind']);
    expect(tools.find(x => x.name === 'hire_human')!.inputSchema.required).toEqual(expect.arrayContaining(['question', 'place', 'radius_m', 'wage_eudemo', 'deadline_minutes']));
    await t.stop();
  });
  it('an invalid badge is refused with a plain reason', async () => {
    const t = await rig('invalid'); const r: any = await t.client.callTool({ name: 'hire_human', arguments: args });
    expect(r.isError).toBe(true); expect(txt(r)).toMatch(/no valid Concordium badge/); await t.stop();
  });
  it('an UNKNOWN badge says retry and explicitly "NOT a rejection"', async () => {
    const t = await rig('unknown'); const r: any = await t.client.callTool({ name: 'hire_human', arguments: args });
    expect(r.isError).toBe(true); expect(txt(r)).toMatch(/NOT a rejection/); expect(txt(r)).toMatch(/Retry/); await t.stop();
  });
  it('a wage above the cap is rejected by input validation', async () => {
    const t = await rig(); const r: any = await t.client.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 50 } }).catch(e => ({ isError: true, content: [{ type: 'text', text: String(e) }] }));
    expect(r.isError).toBe(true); await t.stop();
  });
  it('end to end: hire, worker accepts, escrow, proof (image returned), approve, release, receipt', async () => {
    const t = await rig();
    const hired: any = await t.client.callTool({ name: 'hire_human', arguments: args });
    expect(hired.isError, txt(hired)).toBeFalsy(); const id = hired.structuredContent.taskId as string;
    expect(txt(hired)).toMatch(/POSTED/); expect(txt(hired)).toMatch(/TESTNET/); expect(txt(hired)).toMatch(/Agent badge: valid/);
    const who: any = await t.client.callTool({ name: 'who_is_behind', arguments: { task_id: id } });
    expect(who.isError, txt(who)).toBeFalsy(); expect(txt(who)).toMatch(/Authority .chain.:/); expect(txt(who)).toMatch(/Convenience .registry MCP.:/); expect(txt(who)).toMatch(/Owner proof/); expect(txt(who)).not.toMatch(/reputation|score|rating/i);
    const rec: any = await t.client.callTool({ name: 'art12_record', arguments: { task_id: id } });
    expect(rec.isError, txt(rec)).toBeFalsy(); expect(rec.structuredContent.record.agent.client).toMatch(/mcp-test|test/i); expect(rec.structuredContent.record.lawfulRouteToOwner).toMatch(/cannot unmask anyone/);
    // the worker accepts and signs; the MCP server's background driver signs the agent side and funds
    await t.worker.accept(id);
    for (let i = 0; i < 100; i++) {
      await t.worker.signPending();
      const s: any = await t.client.callTool({ name: 'task_status', arguments: { task_id: id } });
      if (!s.structuredContent) { await new Promise(r => setTimeout(r, 50)); continue; } // a poll can land while the driver is mid-step; retry
      if (s.structuredContent.status === 'escrow_funded') { expect(txt(s)).toMatch(/wage locked in escrow: https:\/\/ccdexplorer\.io\/testnet\/transaction\/[0-9a-f]{64}/); expect(txt(s)).toMatch(/Nonce word/); break; }
      await new Promise(r => setTimeout(r, 50));
      if (i === 99) throw new Error('never funded');
    }
    await t.worker.submitProof(photo, Buffer.from(t.agent.kem.publicKey).toString('hex'), { capturedAt: new Date().toISOString(), lat: 55.6762, lon: 12.5683, dwellSeconds: 75 });
    const s2: any = await t.client.callTool({ name: 'task_status', arguments: { task_id: id } });
    expect(s2.structuredContent.status).toBe('proof_submitted');
    const img = (s2.content as any[]).find(c => c.type === 'image'); expect(img.mimeType).toBe('image/png'); expect(Buffer.from(img.data, 'base64').equals(Buffer.from(photo))).toBe(true);
    expect(txt(s2)).toMatch(/decrypted locally/);
    // approve blocks until the worker signs the release: run the worker concurrently
    const workerLoop = setInterval(() => { t.worker.signPending({ expectRelease: { escrow: ADDR.escrows[0], micro: '1500000' } }).catch(() => undefined); }, 60);
    const appr: any = await t.client.callTool({ name: 'approve', arguments: { task_id: id } });
    clearInterval(workerLoop);
    expect(appr.structuredContent.status).toBe('released'); expect(appr.structuredContent.releaseTx).toMatch(/^[0-9a-f]{64}$/); expect(appr.structuredContent.anchorTx).toMatch(/^[0-9a-f]{64}$/);
    expect(txt(appr)).toMatch(/wage released to worker: https:\/\/ccdexplorer\.io\/testnet\/transaction\//);
    const rc: any = await t.client.callTool({ name: 'receipt', arguments: { task_id: id } });
    expect(txt(rc)).toMatch(/both valid/); expect(txt(rc)).toMatch(/anchor matches receipt hash: true/); expect(txt(rc)).toMatch(/Bogus-hash control rejected: true/); expect(txt(rc)).toMatch(/1, 2, 3/);
    expect(rc.structuredContent.anchorMatches).toBe(true);
    await t.stop();
  });
  it('reject opens a dispute and says the wage stays locked', async () => {
    const t = await rig(); const hired: any = await t.client.callTool({ name: 'hire_human', arguments: args }); const id = hired.structuredContent.taskId;
    await t.worker.accept(id);
    for (let i = 0; i < 100; i++) {
      await t.worker.signPending(); const s: any = await t.client.callTool({ name: 'task_status', arguments: { task_id: id } });
      expect(s.isError).toBeFalsy(); // a status poll racing the background driver still returns the state
      if (s.structuredContent.status === 'escrow_funded') break; await new Promise(r => setTimeout(r, 50));
      if (i === 99) throw new Error('never funded');
    }
    await t.worker.submitProof(photo, Buffer.from(t.agent.kem.publicKey).toString('hex'), { capturedAt: new Date().toISOString(), lat: 55.6762, lon: 12.5683, dwellSeconds: 75 });
    const rj: any = await t.client.callTool({ name: 'reject', arguments: { task_id: id, reason: 'The photo is blurry' } });
    expect(rj.structuredContent.status).toBe('disputed'); expect(txt(rj)).toMatch(/Rejection reason: The photo is blurry/); expect(txt(rj)).toMatch(/locked/);
    await t.stop();
  });
  it('an unknown task id is an error result, not a crash', async () => {
    const t = await rig(); const r: any = await t.client.callTool({ name: 'task_status', arguments: { task_id: 'T-nope' } }); expect(r.isError).toBe(true); await t.stop();
  });
});

describe('format helpers', () => {
  it('eudemoToMicro', () => { expect(eudemoToMicro(1.5)).toBe('1500000'); expect(eudemoToMicro(0.000001)).toBe('1'); expect(() => eudemoToMicro(0)).toThrow(); expect(() => eudemoToMicro(NaN)).toThrow(); });
  it('sniffImageMime', () => { expect(sniffImageMime(photo)).toBe('image/png'); expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg'); expect(sniffImageMime(new Uint8Array([1, 2, 3]))).toBeNull(); });
  it('describeTask always labels testnet and lists every tx link', () => {
    const s = describeTask({ id: 'T-1', status: 'released', question: 'q', wage: '1.5 EUDemo', deadline: 'd', place: { label: 'L', lat: 1, lon: 2 }, escrowAccount: 'E', worker: 'W', nonceWord: null, rejectReason: null, verdict: 'approved', proof: null,
      txs: { deploy: null, fund: { hash: 'a'.repeat(64), explorer: 'https://ccdexplorer.io/testnet/transaction/' + 'a'.repeat(64) }, release: { hash: 'b'.repeat(64), explorer: 'https://ccdexplorer.io/testnet/transaction/' + 'b'.repeat(64) }, refund: null, anchor: null } });
    expect(s).toMatch(/TESTNET/); expect(s.match(/ccdexplorer\.io\/testnet\/transaction\//g)).toHaveLength(2);
  });
});

import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startMcpHttp } from '../src/http.js';
describe('MCP over streamable HTTP', () => {
  it('lists the tools and a gated hire is refused, over a real socket', async () => {
    const chain = new FakeChain(); const fundingKey = newEdKey();
    const hands = new Hands({ book: new TaskBook(':memory:'), chain, registry: { checkBadge: t => fakeRegistry({ '7002': 'invalid' }).checkBadge(t) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: fakeVerifier(chain).core, cfg: { requireAgentAccountMatchesRegistry: false } });
    const http = new HandsHttp(createApp(hands));
    const agent = new AgentSide(http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, fundingKey.signingKey) }, fakeVerifyEscrow);
    const s2 = await startMcpHttp({ port: 0, agent, http });
    const client = new Client({ name: 'http-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(s2.url)));
    expect((await client.listTools()).tools).toHaveLength(8);
    const r: any = await client.callTool({ name: 'hire_human', arguments: args });
    expect(r.isError).toBe(true); expect(txt(r)).toMatch(/no valid Concordium badge/);
    await client.close(); await s2.close();
  });
});

describe('MCP consent above a cap and hire_agent', () => {
  it('hire_human above the cap returns consent_required with the exact question; at the cap the agent acts alone', async () => {
    // the API re-reads the QHC1 anchor the MCP door forwards (consentTx) and uses it up once the task is stored
    let anchorForApi = '';
    const t = await rig('valid', async tx => { const b = await fakeRegistry({ '7002': 'valid' }).checkBadge('7002'); return tx === 'ab'.repeat(32) && anchorForApi ? { found: true, dataHex: anchorForApi, sender: b.agent!.ownerAccount!, blockTimeMs: Date.now() } : { found: false }; });
    const { ConsentLedger, consentAnchorHex, questionHashHex } = await import('@qhands/chain');
    const owner = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A'; const ledger = new ConsentLedger(); let anchorData = '';
    const { server } = createMcpServer({ agent: t.agent, http: t.http, pollMs: 40, consent: { ownerAccount: owner, ledger, capMicro: 1_000_000n, verify: async o => { const want = consentAnchorHex(questionHashHex(o.question)); anchorData = want; anchorForApi = want; return o.txHash === 'ab'.repeat(32) ? { ok: true, questionHash: want, sender: owner, blockTimeMs: null } : { ok: false, code: 'not_found', reason: 'no anchor' }; } } });
    const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: 'x', version: '1' }); await Promise.all([server.connect(a), c.connect(b)]);
    const r: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2 } });
    expect(txt(r)).toMatch(/consent_required/); expect(r.structuredContent.consent_required).toBe(true); expect(r.structuredContent.question).toMatchObject({ kind: 'hire_human', wageMicro: '2000000', agentToken: '7002' });
    expect(r.structuredContent.anchorDataHex.startsWith('51484331')).toBe(true); expect(t.chain).toBeDefined();
    const bad: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2, deadline_iso: r.structuredContent.deadline_iso, consent_tx: 'cd'.repeat(32) } });
    expect(bad.isError).toBe(true); expect(txt(bad)).toMatch(/consent refused/);
    const atCap: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 1 } });
    expect(atCap.isError, txt(atCap)).toBeFalsy(); expect(atCap.structuredContent.taskId).toBeTruthy();
    const ok: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2, deadline_iso: r.structuredContent.deadline_iso, consent_tx: 'ab'.repeat(32) } });
    expect(ok.isError, txt(ok)).toBeFalsy(); expect(anchorData.length).toBe(72);
    const again: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2, deadline_iso: r.structuredContent.deadline_iso, consent_tx: 'ab'.repeat(32) } });
    expect(again.isError).toBe(true); expect(txt(again)).toMatch(/consent_replayed|already used/);
    const view: any = await t.http.get(`/tasks/${ok.structuredContent.taskId}`); expect((view.task ?? view).consent).toMatchObject({ tx: 'ab'.repeat(32) });
    await c.close(); await t.stop();
  });
  it('hire_human above the cap with a wallet consent: the owner signature over the exact question hires once; a changed wage or a replay is refused; the page link is offered', async () => {
    const t = await rig();
    const { ConsentLedger, signControl, verifyControlWithKeys, localKeySigner, newEdKey, walletConsentMessage, verifyWalletConsent } = await import('@qhands/chain');
    const owner = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A'; const key = newEdKey(); const ledger = new ConsentLedger();
    const verifyControl = async (a: string, m: string, sg: any) => ({ ok: await verifyControlWithKeys(a, m, sg, { 0: key.publicKey }, 1) });
    const { server } = createMcpServer({ agent: t.agent, http: t.http, pollMs: 40, consent: { ownerAccount: owner, ledger, capMicro: 1_000_000n, webBase: 'https://example.test', verifyWallet: o => verifyWalletConsent({ ...o, verifyControl }) } });
    const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: 'x', version: '1' }); await Promise.all([server.connect(a), c.connect(b)]);
    const r: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2 } });
    expect(r.structuredContent.consent_required).toBe(true); expect(r.structuredContent.consent_page).toMatch(/^https:\/\/example\.test\/consent#/);
    const q = r.structuredContent.question; const issuedAt = new Date().toISOString();
    const signature = await signControl(owner, walletConsentMessage(q, issuedAt), [localKeySigner(0, key.signingKey)]);
    const wrongWage: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 3, deadline_iso: q.deadline, consent_wallet: { issuedAt, signature } } });
    expect(wrongWage.isError).toBe(true); expect(txt(wrongWage)).toMatch(/consent refused/);
    const ok: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2, deadline_iso: q.deadline, consent_wallet: { issuedAt, signature } } });
    expect(ok.isError, txt(ok)).toBeFalsy(); expect(ok.structuredContent.taskId).toBeTruthy();
    const replay: any = await c.callTool({ name: 'hire_human', arguments: { ...args, wage_eudemo: 2, deadline_iso: q.deadline, consent_wallet: { issuedAt, signature } } });
    expect(replay.isError).toBe(true); expect(txt(replay)).toMatch(/replayed/);
    await c.close(); await t.stop();
  });

  it('hire_agent is offered only when a2a is configured, and relays consent_required and refusals', async () => {
    const t = await rig(); expect((await t.client.listTools()).tools.map(x => x.name)).not.toContain('hire_agent');
    const outcomes: any[] = [
      { status: 'consent_required', question: { v: 1, kind: 'hire_agent', deadline: '2026-12-05T10:00:00.000Z' }, questionHash: 'h', anchorDataHex: '51484331aa', capMicro: '1000000', howTo: 'owner anchors' },
      { status: 'refused', stage: 'worker_badge', code: 'badge_invalid', reason: 'card hash differs' },
      { status: 'refused', stage: 'worker_badge', code: 'registry_unknown', reason: '429', retry: true },
    ];
    const { server } = createMcpServer({ agent: t.agent, http: t.http, a2a: { payer: {} as never, hire: async () => outcomes.shift() } });
    const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: 'x', version: '1' }); await Promise.all([server.connect(a), c.connect(b)]);
    expect((await c.listTools()).tools.map(x => x.name)).toContain('hire_agent');
    const call = (): Promise<any> => c.callTool({ name: 'hire_agent', arguments: { endpoint: 'http://w.test', worker_token: '1722', document_url: 'https://example.org/d', expected_sha256: 'a'.repeat(64), max_price_eudemo: 3 } });
    const r1 = await call(); expect(r1.structuredContent.consent_required).toBe(true); expect(txt(r1)).toMatch(/consent_required/);
    const r2 = await call(); expect(r2.isError).toBe(true); expect(txt(r2)).toMatch(/badge_invalid/); expect(txt(r2)).toMatch(/Nothing moved/);
    const r3 = await call(); expect(txt(r3)).toMatch(/not a verdict/);
    await c.close(); await t.stop();
  });
});
