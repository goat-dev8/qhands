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

async function rig(badge: 'valid' | 'invalid' | 'unknown' = 'valid') {
  const chain = new FakeChain(); const fundingKey = newEdKey(); chain.fundingKeys.set(ADDR.agent, fundingKey.publicKey); chain.listed.add(ADDR.agent);
  const state: Record<string, 'valid' | 'invalid' | 'unknown'> = { '7002': badge };
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, registry: { checkBadge: t => fakeRegistry(state).checkBadge(t) }, workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: fakeVerifier(chain).core, cfg: { requireAgentAccountMatchesRegistry: false } });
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
    expect(tools.map(x => x.name).sort()).toEqual(['approve', 'art12_record', 'hire_human', 'receipt', 'reject', 'task_status', 'who_is_behind']);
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
    expect(who.isError, txt(who)).toBeFalsy(); expect(txt(who)).toMatch(/Authority .chain.:/); expect(txt(who)).toMatch(/Convenience .registry MCP.:/); expect(txt(who)).not.toMatch(/reputation|score|rating/i);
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
    for (let i = 0; i < 100; i++) { await t.worker.signPending(); const s: any = await t.client.callTool({ name: 'task_status', arguments: { task_id: id } }); if (s.structuredContent.status === 'escrow_funded') break; await new Promise(r => setTimeout(r, 50)); }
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
    expect((await client.listTools()).tools).toHaveLength(7);
    const r: any = await client.callTool({ name: 'hire_human', arguments: args });
    expect(r.isError).toBe(true); expect(txt(r)).toMatch(/no valid Concordium badge/);
    await client.close(); await s2.close();
  });
});
