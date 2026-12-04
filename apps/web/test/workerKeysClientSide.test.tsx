import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { verifyDigestSig } from '../src/lib/crypto';

// custody v2 self-custody: both worker escrow keys are made in this browser; only public keys and signatures may leave it
vi.mock('../src/components/MapView', () => ({ default: () => null }));
vi.mock('../src/lib/wallet', () => ({ walletPresent: async () => false, sendSponsoredWithWallet: async () => { throw new Error('no wallet in this test'); } }));
vi.mock('../src/lib/verifySign', async () => {
  const real: any = await vi.importActual('../src/lib/verifySign');
  return { ...real, verifyBeforeSign: (p: any, c: any) => real.verifyBeforeSign(p, c, async (x: any) => x.digest) }; // field checks real; digest recompute stubbed (fake params)
});

const ID = 'T-selfcust01'; const WORKER = '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3';
const ESCROW = '38vN8Kcip2WoL1wrj3ERWeVR3GwUd3KS9c3FaiRRP5BuWUBvAk'; const AGENT = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ';
const nul = { deploy: null, fund: null, release: null, refund: null, anchor: null };
const task = (status: string) => ({ id: ID, status, agentToken: '1716', agentAccount: AGENT, ownerAccount: AGENT, question: 'Photo', place: { lat: 55.6, lon: 12.5, label: 'X' }, radiusM: 300, wageMicro: '1000000', wage: '1', deadline: new Date(Date.now() + 3600_000).toISOString(),
  worker: status === 'posted' ? null : WORKER, nonceWord: null, escrowAccount: status === 'posted' ? null : ESCROW, txs: nul, proof: null, rejectReason: null, verdict: null, receiptHash: null, anchorError: null, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z',
  policy: { contract: '<13232,0>', taskId: '11' }, custody: { version: 2, keys: ['agent', 'worker', 'verifierA', 'verifierB', 'workerB'], credentialThreshold: 4, teamKeys: 3, release: '1,2,3,4', refund: '0,1,2,3', limit: 'x' } });

let status = 'posted'; const sent: { url: string; init: RequestInit }[] = [];
const D1 = 'ab'.repeat(32), D2 = 'cd'.repeat(32);
const pending = () => status === 'accepted' ? [{ actionId: 'a1', kind: 'refund_presign', digest: D1, params: { sender: ESCROW, recipient: AGENT, micro: '1000000', nonce: 1, numSignatures: 4, memo: `QHR2:${ID}` }, rolesNeeded: ['worker'], signed: [] }]
  : status === 'approved' ? [{ actionId: 'a2', kind: 'release', digest: D2, signatureB: true, params: { sender: ESCROW, recipient: WORKER, micro: '1000000', numSignatures: 4, expirySec: Math.floor(Date.now() / 1000) + 600 }, rolesNeeded: ['worker'], signed: [] }] : [];
beforeEach(() => {
  localStorage.clear(); sent.length = 0; status = 'posted'; localStorage.setItem('hands.worker.account', WORKER);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    sent.push({ url, init }); const path = url.replace(/^\/api/, '');
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (path === `/tasks/${ID}`) return json({ task: task(status) });
    if (path === `/tasks/${ID}/accept`) { status = 'accepted'; return json({ workerKey: 'wk-secret-from-server', nonceWord: 'n', nonceIssuedAt: '2026-12-05T00:00:00Z', verification: { level: 'V1_RECORD', label: 'x' } }); }
    if (path === `/tasks/${ID}/capture-info`) return json({ phoneSession: true, sessionId: 'sess1', acceptTx: { hash: 'ab'.repeat(32), explorer: 'x' }, handOver: null });
    if (path === `/tasks/${ID}/capture-grant`) return json({ ok: true });
    if (path.startsWith(`/tasks/${ID}/pending`)) return json({ pending: pending() });
    return json({});
  }));
});

describe('custody v2 worker page: both worker keys stay in this browser', () => {
  it('accept sends two distinct public keys; the pre-signed refund and the release are signed here; no secret ever leaves', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { default: WorkerTask } = await import('../src/pages/WorkerTask');
    render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/w/task/${ID}`]}><Routes><Route path="/w/task/:id" element={<WorkerTask />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText(/5-key escrow/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /accept this task/i }));
    await waitFor(() => expect(sent.some(s => s.url.endsWith('/signatures'))).toBe(true), { timeout: 8000 });
    const k1 = JSON.parse(localStorage.getItem(`hands.worker.key.${ID}`)!), k2 = JSON.parse(localStorage.getItem(`hands.worker.keyB.${ID}`)!);
    expect(k1.secret).toMatch(/^[0-9a-f]{64}$/); expect(k2.secret).toMatch(/^[0-9a-f]{64}$/); expect(k1.pub).not.toBe(k2.pub);
    const accept = JSON.parse(String(sent.find(s => s.url.endsWith('/accept'))!.init.body));
    expect(accept).toEqual({ workerAccount: WORKER, workerPublicKey: k1.pub, workerPublicKeyB: k2.pub });
    const refund = JSON.parse(String(sent.find(s => s.url.endsWith('/signatures'))!.init.body));
    expect(refund.actionId).toBe('a1'); expect(verifyDigestSig(D1, refund.signature, k1.pub)).toBe(true); expect(refund.signatureB).toBeUndefined(); // refund: key 1 only
    status = 'approved'; await qc.invalidateQueries();
    await waitFor(() => expect(sent.filter(s => s.url.endsWith('/signatures')).length).toBe(2), { timeout: 8000 });
    const rel = JSON.parse(String(sent.filter(s => s.url.endsWith('/signatures'))[1].init.body));
    expect(verifyDigestSig(D2, rel.signature, k1.pub)).toBe(true); expect(verifyDigestSig(D2, rel.signatureB, k2.pub)).toBe(true);
    // nothing that left the page (URL, headers, body) contains either secret key
    for (const s of sent) { const all = s.url + JSON.stringify(s.init.headers ?? {}) + String(s.init.body ?? ''); expect(all).not.toContain(k1.secret); expect(all).not.toContain(k2.secret); }
  }, 20000);

  it('photo hand-over to a phone is signed in this browser with this task\'s own key 1; the phone only uploads the photo', async () => {
    const { captureDigest } = await import('../src/lib/crypto');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { default: WorkerTask } = await import('../src/pages/WorkerTask');
    render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/w/task/${ID}`]}><Routes><Route path="/w/task/:id" element={<WorkerTask />} /></Routes></MemoryRouter></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name: /accept this task/i }));
    await waitFor(() => expect(sent.some(s => s.url.endsWith('/signatures'))).toBe(true), { timeout: 8000 });
    const k1 = JSON.parse(localStorage.getItem(`hands.worker.key.${ID}`)!), k2 = JSON.parse(localStorage.getItem(`hands.worker.keyB.${ID}`)!);
    status = 'escrow_funded'; await qc.invalidateQueries();
    await userEvent.click(await screen.findByRole('button', { name: /hand the photo step to the phone/i }));
    await waitFor(() => expect(sent.some(s => s.url.endsWith('/capture-grant'))).toBe(true), { timeout: 8000 });
    const g = sent.find(s => s.url.endsWith('/capture-grant'))!; const body = JSON.parse(String(g.init.body));
    expect(verifyDigestSig(captureDigest(ID, 'ab'.repeat(32), 'sess1'), body.signature, k1.pub)).toBe(true); // key 1 of the escrow signs the hand-over
    expect(Object.keys(body)).toEqual(['signature']);
    for (const x of sent) { const all = x.url + JSON.stringify(x.init.headers ?? {}) + String(x.init.body ?? ''); expect(all).not.toContain(k1.secret); expect(all).not.toContain(k2.secret); }
  }, 20000);
});
