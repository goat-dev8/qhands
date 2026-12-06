import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateHybridKeys, generateHistoryKeys, makeQSeal, dataHashOf, sealId, buildDay, anchorMemo, hybridSign, envelopeHash, inclusionProof } from '@qhands/receipt';
import { run, HND1, USAGE, type Deps } from '../src/run.js';

const keys = generateHybridKeys(); const hk = generateHistoryKeys();
const seals = [0, 1, 2, 3, 4].map(i => makeQSeal({ kind: (['post', 'accept', 'proof', 'attest', 'release'] as const)[i]!, taskId: 'T-0123456789', at: `2026-12-04T12:00:1${i}.000Z`, actor: 't', dataHash: dataHashOf({ i }), refs: {} }, keys));
const day = buildDay('2026-12-04', seals, hk, null);
const TX = 'a'.repeat(64), BLOCK = 'b'.repeat(64);
const bundle = { date: '2026-12-04', signed: day.signed, seals, previous: null, anchor: { txHash: TX, blockHash: BLOCK } };
const memoHex = Buffer.from(anchorMemo(day.signed)).toString('hex');

function mk(routes: Record<string, unknown>, chain: Record<string, string> = {}) {
  const out: string[] = []; const errs: string[] = [];
  const d: Deps = {
    fetch: async url => { const k = Object.keys(routes).find(x => url.endsWith(x)); return { ok: !!k, status: k ? 200 : 404, json: async () => routes[k!] }; },
    readAnchor: async (tx, hex) => ({ found: tx in chain, matches: chain[tx] === hex, blockHash: BLOCK }),
    verifyEscrow: async () => ({ matchesDesign: true, credentialThreshold: 4, keyIndexes: [0, 1, 2, 3, 4] }),
    log: l => out.push(l), err: l => errs.push(l),
  };
  return { d, out, errs };
}

describe('qhands-verify escrow, custody v3', () => {
  const calls: { keys: Record<string, string>; version?: number }[] = [];
  const t = () => { const m = mk({}); m.d.verifyEscrow = async (_a, keys, _n, version) => { calls.push({ keys, version }); return { matchesDesign: true, credentialThreshold: 4, keyIndexes: [0, 1, 2, 3] }; }; return m; };
  const k3 = ['--worker', 'w', '--worker-b', 'wb', '--verifier-a', 'va', '--verifier-b', 'vb'];
  it('--custody v3 needs no --agent and sends the four v3 roles', async () => {
    calls.length = 0; const m = t();
    expect(await run(['escrow', 'acct', '--custody', 'v3', ...k3], m.d)).toBe(0);
    expect(calls[0]).toEqual({ keys: { worker: 'w', workerB: 'wb', verifierA: 'va', verifierB: 'vb' }, version: 3 });
    expect(m.out.join(' ')).toMatch(/custody v3: credential threshold 4 of 4 keys, no agent key/);
  });
  it('auto-detects v3 when --agent is omitted and --worker-b is given; keeps v2 and v1', async () => {
    calls.length = 0; const m = t();
    expect(await run(['escrow', 'acct', ...k3], m.d)).toBe(0); expect(calls[0].version).toBe(3);
    expect(await run(['escrow', 'acct', '--agent', 'ag', ...k3], m.d)).toBe(0); expect(calls[1].version).toBe(2); expect(calls[1].keys.agent).toBe('ag');
    expect(await run(['escrow', 'acct', '--agent', 'ag', '--worker', 'w', '--verifier-a', 'va', '--verifier-b', 'vb'], m.d)).toBe(0); expect(calls[2].version).toBe(1);
  });
  it('usage errors: v3 with --agent, v3 without --worker-b, unknown --custody; a failing structure exits 1', async () => {
    const m = t();
    expect(await run(['escrow', 'acct', '--custody', 'v3', '--agent', 'ag', ...k3], m.d)).toBe(2);
    expect(await run(['escrow', 'acct', '--custody', 'v3', '--worker', 'w', '--verifier-a', 'va', '--verifier-b', 'vb'], m.d)).toBe(2);
    expect(await run(['escrow', 'acct', '--custody', 'v9', ...k3], m.d)).toBe(2);
    m.d.verifyEscrow = async () => ({ matchesDesign: false, credentialThreshold: 3, keyIndexes: [0, 1, 2, 3] });
    expect(await run(['escrow', 'acct', '--custody', 'v3', ...k3], m.d)).toBe(1);
  });
  it('the usage text documents v3', () => { expect(USAGE).toMatch(/--custody v3/); });
});

describe('qhands-verify day', () => {
  it('passes for a genuine bundle, with the chain anchor', async () => {
    const t = mk({ '/history/2026-12-04': bundle }, { [TX]: memoHex });
    expect(await run(['day', '2026-12-04', '--api', 'http://x', '--chain'], t.d)).toBe(0); expect(t.out.join('\n')).toMatch(/DAY VERIFIED/);
  });
  it('fails when a seal is removed, when the anchor data differs, and when the key pin is wrong', async () => {
    const cut = mk({ '/history/2026-12-04': { ...bundle, seals: seals.slice(1) } }); expect(await run(['day', '2026-12-04', '--api', 'http://x'], cut.d)).toBe(1);
    const wrongChain = mk({ '/history/2026-12-04': bundle }, { [TX]: 'ff'.repeat(36) }); expect(await run(['day', '2026-12-04', '--api', 'http://x', '--chain'], wrongChain.d)).toBe(1);
    const pin = mk({ '/history/2026-12-04': bundle }); expect(await run(['day', '2026-12-04', '--api', 'http://x', '--history-key', '0'.repeat(64)], pin.d)).toBe(1);
  });
  it('a bundle for another date and an unanchored day with --chain both fail; a 404 is an error (2)', async () => {
    expect(await run(['day', '2026-12-05', '--api', 'http://x'], mk({ '/history/2026-12-05': bundle }).d)).toBe(1);
    expect(await run(['day', '2026-12-04', '--api', 'http://x', '--chain'], mk({ '/history/2026-12-04': { ...bundle, anchor: null } }).d)).toBe(1);
    const t = mk({}); expect(await run(['day', '2026-12-03', '--api', 'http://x'], t.d)).toBe(2); expect(t.errs.join()).toMatch(/404/);
  });
  it('reads a bundle from --file', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'qv-')), 'b.json'); writeFileSync(f, JSON.stringify(bundle));
    expect(await run(['day', '2026-12-04', '--file', f], mk({}).d)).toBe(0);
  });
});

describe('qhands-verify seal', () => {
  const id = sealId(seals[3]!);
  const proof = (over: object = {}) => ({ sealId: id, seal: seals[3], inclusion: inclusionProof(seals.map(sealId), 3), signedRoot: day.signed, anchor: bundle.anchor, ...over });
  it('verifies an inclusion proof and rejects a wrong path or another seal', async () => {
    expect(await run(['seal', '2026-12-04', id, '--api', 'http://x', '--chain'], mk({ [`/history/2026-12-04/proof/${id}`]: proof() }, { [TX]: memoHex }).d)).toBe(0);
    const bad = proof({ inclusion: { ...inclusionProof(seals.map(sealId), 3), index: 2 } });
    expect(await run(['seal', '2026-12-04', id, '--api', 'http://x'], mk({ [`/history/2026-12-04/proof/${id}`]: bad }).d)).toBe(1);
    expect(await run(['seal', '2026-12-04', id, '--api', 'http://x'], mk({ [`/history/2026-12-04/proof/${id}`]: proof({ seal: seals[0] }) }).d)).toBe(1);
  });
});

describe('qhands-verify task and receipt', () => {
  const env = hybridSign({ taskId: 'T-0123456789', released: true }, keys);
  const page = (over: object = {}) => ({ taskId: 'T-0123456789', status: 'released', receipt: { envelope: env }, hashes: { anchoredData: HND1 + envelopeHash(env) }, txs: { anchor: { hash: TX }, release: { hash: 'c'.repeat(64) } }, qseals: seals.map(s => ({ id: sealId(s), envelope: s })), ...over });
  it('verifies receipt, anchor and every Q-Seal; fails on a tampered receipt or seal', async () => {
    expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], mk({ '/proof/T-0123456789?live=0': page() }, { [TX]: HND1 + envelopeHash(env) }).d)).toBe(0);
    const tampered = { ...env, receipt: { ...(env.receipt as object), released: false } };
    expect(await run(['task', 'T-0123456789', '--api', 'http://x'], mk({ '/proof/T-0123456789?live=0': page({ receipt: { envelope: tampered } }) }).d)).toBe(1);
    const badSeal = { ...seals[0]!, receipt: { ...seals[0]!.receipt, actor: 'evil' } };
    expect(await run(['task', 'T-0123456789', '--api', 'http://x'], mk({ '/proof/T-0123456789?live=0': page({ qseals: [{ id: sealId(seals[0]!), envelope: badSeal }] }) }).d)).toBe(1);
    expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], mk({ '/proof/T-0123456789?live=0': page() }, { [TX]: 'ee'.repeat(36) }).d)).toBe(1);
  });
  it('a task without a receipt fails; a receipt file is checked against the HND1 anchor', async () => {
    expect(await run(['task', 'T-0123456789', '--api', 'http://x'], mk({ '/proof/T-0123456789?live=0': page({ receipt: null, status: 'posted' }) }).d)).toBe(1);
    const f = join(mkdtempSync(join(tmpdir(), 'qv-')), 'r.json'); writeFileSync(f, JSON.stringify(env));
    expect(await run(['receipt', f, '--chain', TX], mk({}, { [TX]: HND1 + envelopeHash(env) }).d)).toBe(0);
    expect(await run(['receipt', f, '--chain', TX], mk({}, { [TX]: HND1 + '00'.repeat(32) }).d)).toBe(1);
  });
  it('escrow needs its key flags, and usage errors exit 2', async () => {
    expect(await run(['escrow', 'acct', '--agent', 'a'], mk({}).d)).toBe(2);
    expect(await run(['escrow', 'acct', '--agent', 'a', '--worker', 'b', '--verifier-a', 'c', '--verifier-b', 'd', '--worker-b', 'e'], mk({}).d)).toBe(0);
    expect(await run([], mk({}).d)).toBe(2);
  });
});
