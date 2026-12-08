import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import * as sdk from '@concordium/web-sdk';
import { generateHybridKeys, makeQSeal, dataHashOf, sealId, hybridSign, envelopeHash } from '@qhands/receipt';
import { run, HND1, type Deps } from '../src/run.js';
import { txFromWalletProxy, txFromBlockItem, cborText, tokenAddress, type ChainReader, type TxRead, type AgentRecord } from '../src/chain.js';
import { parseViewTask, wageMicro, refundChecks, CONSENT_PREFIX_HEX } from '../src/task-chain.js';
import { runClaims, summarize, parseViewConfig, BOGUS_TX, CLAIM_IDS, type Http } from '../src/claims.js';
import { mainnetDry } from '../src/mainnet.js';
import { reconcile } from '../src/reconcile.js';

const here = import.meta.dirname; const fx = (n: string) => JSON.parse(readFileSync(join(here, 'fixtures', n), 'utf8'));
const refundedPage = fx('refunded-T-a3509b4611.proof.json'); const refundedChain = fx('refunded-T-a3509b4611.chain.json');
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const acct = (a: string) => Buffer.from(sdk.AccountAddress.fromBase58(a).decodedAddress);
const u64 = (n: string | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const viewTaskHex = (v: any) => Buffer.concat([u64(v.agentToken), acct(v.agentAccount), acct(v.escrow), u64(v.wage), u64(v.deadlineMs), Buffer.from(v.country), Buffer.from([1]), acct(v.worker), Buffer.from([v.status]), Buffer.from([0]), Buffer.from([0])]).toString('hex');
const net = () => Object.assign(new Error('No connection established'), { code: 'UNAVAILABLE' });

/** A chain reader over a fixture. `offline` makes every node-only read fail with a network error (as on a machine that cannot reach port 20000). */
function fakeChain(c: any, o: { offline?: boolean; agents?: Record<string, AgentRecord | null>; findAll?: boolean } = {}): ChainReader {
  return {
    async tx(h) { if (o.findAll) return { found: true, ok: true, sender: '', transfers: [], dataHex: null, blockHash: null, updates: [], source: 'node' }; return (c.txs?.[h] as TxRead) ?? { found: false, ok: false, sender: '', transfers: [], dataHex: null, blockHash: null, updates: [], source: 'node' }; },
    async keys(a) { if (o.offline) throw net(); const k = c.keys?.[a]; if (!k) throw new Error('account not found'); return { ...k, keys: Object.fromEntries(Object.entries(k.keys).map(([i, v]) => [Number(i), v as string])) }; },
    async signers(h) { if (o.offline) throw net(); return c.signers?.[h] ?? null; },
    async view(contract, name, param) {
      if (o.offline) throw net();
      if (name === 'qhands_policy.view_task' && c.viewTask && contract === c.viewTask.contract && param === u64(c.viewTask.policyTaskId).toString('hex')) return { ok: true, returnHex: viewTaskHex(c.viewTask) };
      if (name === 'qhands_policy.view_config' && c.viewConfig?.[contract]) return { ok: true, returnHex: c.viewConfig[contract] };
      return { ok: false, reject: 'TaskNotFound' };
    },
    async agentOf(_r, token) { if (o.offline) throw net(); return o.agents?.[token] ?? null; },
    async instance() { if (o.offline) throw net(); return { exists: true, name: 'init_CIS-8004' }; },
  };
}
function mk(routes: Record<string, unknown>, chain: ChainReader, http?: Http) {
  const out: string[] = []; const errs: string[] = [];
  const d: Deps = {
    fetch: async url => { const k = Object.keys(routes).find(x => url.endsWith(x)); return { ok: !!k, status: k ? 200 : 404, json: async () => routes[k!] }; },
    readAnchor: async (tx, hex) => { const t = await chain.tx(tx); return { found: t.found, matches: t.dataHex === hex }; },
    verifyEscrow: async () => ({ matchesDesign: true, credentialThreshold: 4, keyIndexes: [0, 1, 2, 3] }),
    log: l => out.push(l), err: l => errs.push(l),
    http: http ?? (async url => { const k = Object.keys(routes).find(x => url.endsWith(x)); return { status: k ? 200 : 404, json: k ? routes[k] : null, text: JSON.stringify(k ? routes[k] : null), headers: { get: () => null } }; }),
    chain: () => chain, writeFile: () => {},
  };
  return { d, out, errs };
}
const R = '/proof/T-a3509b4611?live=0';

describe('qhands-verify 0.2: refunded tasks verify by the refund chain (T-a3509b4611, where 0.1.1 failed)', () => {
  it('passes without --chain: a refunded task has no completion receipt by design', async () => {
    const m = mk({ [R]: refundedPage }, fakeChain(refundedChain));
    expect(await run(['task', 'T-a3509b4611', '--api', 'http://x'], m.d)).toBe(0);
    expect(m.out.join('\n')).toMatch(/TASK REFUND VERIFIED/); expect(m.out.join('\n')).not.toMatch(/signed receipt/);
  });
  it('passes with --chain: memo QHR3, recipient = funder, amount = wage, attest_refund on <13232,0>, view_task Refunded, keys 0,1,2,3', async () => {
    const m = mk({ [R]: refundedPage }, fakeChain(refundedChain));
    expect(await run(['task', 'T-a3509b4611', '--api', 'http://x', '--chain'], m.d)).toBe(0);
    const t = m.out.join('\n');
    for (const s of ['QHR3:<task id>', 'refund recipient = the account that funded the escrow', 'view_task(31)', 'refund signed by keys 0,1,2,3', 'custody v3 (4 keys, threshold 4)', 'consent: not used']) expect(t).toContain(s);
    expect(t).not.toMatch(/^(FAIL|SKIP)/m);
  });
  it('node unreachable: node-only checks are SKIP (exit 0), and --strict turns that into exit 2', async () => {
    const m = mk({ [R]: refundedPage }, fakeChain(refundedChain, { offline: true }));
    expect(await run(['task', 'T-a3509b4611', '--api', 'http://x', '--chain'], m.d)).toBe(0);
    expect(m.out.filter(l => l.startsWith('SKIP')).length).toBe(3);
    expect(await run(['task', 'T-a3509b4611', '--api', 'http://x', '--chain', '--strict'], mk({ [R]: refundedPage }, fakeChain(refundedChain, { offline: true })).d)).toBe(2);
  });
  const REFUND = '53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50', ATTEST = '14a6e2d37c96dd603ceac32b4d0a44baa0764121d1d8bdacbdbb3c01560eebe5';
  const tampered: [string, (c: any, p: any) => void][] = [
    ['refund memo names another task', c => { c.txs[REFUND].transfers[0].memo = 'QHR3:T-0000000000'; }],
    ['refund paid to someone other than the funder', c => { c.txs[REFUND].transfers[0].to = '3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP'; }],
    ['refund amount differs from the wage', c => { c.txs[REFUND].transfers[0].amountMicro = '999999'; }],
    ['refund left another account', c => { c.txs[REFUND].transfers[0].from = '3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP'; }],
    ['refund rejected on chain', c => { c.txs[REFUND].ok = false; }],
    ['attest tx is not attest_refund', c => { c.txs[ATTEST].updates[0].receiveName = 'qhands_policy.attest'; }],
    ['attest_refund for another policy task', c => { c.txs[ATTEST].updates[0].paramHex = '200000000000000000'; }],
    ['contract says Released, not Refunded', c => { c.viewTask.status = 3; }],
    ['refund signed by 3 keys', c => { c.signers[REFUND].senderKeyIndexes = [0, 2, 3]; }],
    ['escrow has a threshold of 3', c => { c.keys['4qdbuKVCS6pN2d1HRnAd7p7yFp1TJWK6AuxaD853ahmXrF4FFa'].credentialThreshold = 3; }],
    ['proof page claims an unknown policy contract', (_c, p) => { p.policy.contract = '<9999,0>'; }],
    ['proof page has no refund tx', (_c, p) => { p.txs.refund = null; }],
  ];
  for (const [name, f] of tampered) it(`tampered copy exits 1: ${name}`, async () => {
    const c = clone(refundedChain), p = clone(refundedPage); f(c, p);
    expect(await run(['task', 'T-a3509b4611', '--api', 'http://x', '--chain'], mk({ [R]: p }, fakeChain(c)).d)).toBe(1);
  });
  it('custody v1/v2 refunds need the HND1A:<attest_refund tx> memo', async () => {
    const c = clone(refundedChain), p = clone(refundedPage); p.escrow.custodyVersion = 2; c.keys['4qdbuKVCS6pN2d1HRnAd7p7yFp1TJWK6AuxaD853ahmXrF4FFa'].keyIndexes = [0, 1, 2, 3, 4];
    expect((await refundChecks(p, fakeChain(c))).filter(x => !x.ok).map(x => x.name).join()).toMatch(/HND1A/);
    c.txs[REFUND].transfers[0].memo = 'HND1A:' + ATTEST;
    expect((await refundChecks(p, fakeChain(c))).every(x => x.ok)).toBe(true);
  });
});

describe('qhands-verify 0.2: released tasks unchanged, consent links checked only when present', () => {
  const keys = generateHybridKeys();
  const seals = [0, 1].map(i => makeQSeal({ kind: (['post', 'release'] as const)[i]!, taskId: 'T-0123456789', at: `2026-12-04T12:00:1${i}.000Z`, actor: 't', dataHash: dataHashOf({ i }), refs: {} }, keys));
  const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A', ESCROW = '4hdWB8p7c7sJiofrcEpCKJvUnqyPNBZ8bfc9amQu14PwHg2uZP', PAYER = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ';
  const CTX = '1'.repeat(64), QH = '2'.repeat(64), ANCHOR = '3'.repeat(64), FUND = '4'.repeat(64);
  const build = (o: { consent?: boolean; receiptConsent?: object | null } = {}) => {
    const body: any = { taskId: 'T-0123456789', released: true }; if (o.consent && o.receiptConsent !== null) body.consent = o.receiptConsent ?? { tx: CTX, questionHash: QH };
    const env = hybridSign(body, keys);
    const page: any = { taskId: 'T-0123456789', status: 'released', agentToken: '1716', escrow: { account: ESCROW, custodyVersion: 3 }, receipt: { envelope: env }, hashes: { anchoredData: HND1 + envelopeHash(env) },
      txs: { anchor: { hash: ANCHOR }, release: { hash: '5'.repeat(64) }, fund: { hash: FUND } }, qseals: seals.map(s => ({ id: sealId(s), envelope: s })) };
    if (o.consent) page.consent = { tx: CTX, questionHash: QH };
    const chain: any = { txs: {
      [ANCHOR]: { found: true, ok: true, sender: PAYER, transfers: [], dataHex: HND1 + envelopeHash(env), blockHash: null, updates: [], source: 'node' },
      [FUND]: { found: true, ok: true, sender: PAYER, transfers: [{ from: PAYER, to: ESCROW, amountMicro: '1000000', tokenId: 'EUDemo', memo: o.consent ? `QHF1:${CTX}` : null }], dataHex: null, blockHash: null, updates: [], source: 'node' },
      [CTX]: { found: true, ok: true, sender: OWNER, transfers: [], dataHex: CONSENT_PREFIX_HEX + QH, blockHash: null, updates: [], source: 'node' },
    } };
    return { page, chain };
  };
  const agents = { 1716: { tokenId: '1716', ownerAccount: OWNER, status: 'Active', agentUri: null, agentWallet: null, metadataHashHex: null } };
  const P = '/proof/T-0123456789?live=0';
  it('a released task without consent passes and prints "consent: not used"', async () => {
    const { page, chain } = build(); const m = mk({ [P]: page }, fakeChain(chain, { agents }));
    expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], m.d)).toBe(0); expect(m.out.join('\n')).toMatch(/consent: not used/);
  });
  it('a released task with a complete consent chain passes', async () => {
    const { page, chain } = build({ consent: true }); const m = mk({ [P]: page }, fakeChain(chain, { agents }));
    expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], m.d)).toBe(0);
    for (const s of ['"QHC1" + question hash', 'sent by the registry owner', 'QHF1:<consent tx>', 'same consent tx']) expect(m.out.join('\n')).toContain(s);
  });
  const broken: [string, (b: ReturnType<typeof build>) => void][] = [
    ['consent data is another question', b => { b.chain.txs[CTX].dataHex = CONSENT_PREFIX_HEX + '9'.repeat(64); }],
    ['consent sent by an account that is not the registry owner', b => { b.chain.txs[CTX].sender = PAYER; }],
    ['consent tx not on chain', b => { delete b.chain.txs[CTX]; }],
    ['fund memo does not name the consent', b => { b.chain.txs[FUND].transfers[0].memo = 'QHF1:' + '7'.repeat(64); }],
    ['fund memo missing', b => { b.chain.txs[FUND].transfers[0].memo = null; }],
    ['the proof page names another question hash than the signed receipt', b => { b.page.consent.questionHash = '9'.repeat(64); }],
  ];
  for (const [name, f] of broken) it(`broken consent link exits 1: ${name}`, async () => {
    const b = build({ consent: true }); f(b);
    expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], mk({ [P]: b.page }, fakeChain(b.chain, { agents })).d)).toBe(1);
  });
  it('broken consent link exits 1: the signed receipt carries no consent or another one', async () => {
    for (const rc of [null, { tx: '8'.repeat(64), questionHash: QH }]) {
      const b = build({ consent: true, receiptConsent: rc });
      expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], mk({ [P]: b.page }, fakeChain(b.chain, { agents })).d)).toBe(1);
    }
  });
  it('a tampered released receipt still exits 1', async () => {
    const { page, chain } = build(); page.receipt.envelope = { ...page.receipt.envelope, receipt: { ...page.receipt.envelope.receipt, released: false } };
    expect(await run(['task', 'T-0123456789', '--api', 'http://x', '--chain'], mk({ [P]: page }, fakeChain(chain, { agents })).d)).toBe(1);
  });
});

describe('qhands-verify 0.2: registry and mainnet', () => {
  const badge = (over: object = {}) => ({ token_id: 1716, token_address: tokenAddress(1716, 12802), card_sha256: 'c'.repeat(64), badge_valid: true, issues: [], network: 'testnet', on_chain: { owner_account: 'O', agent_uri: 'https://qhands.vercel.app/a.json' }, expected: { contracts: { cis8004: '12802,0' } }, ...over });
  const httpOf = (json: any, status = 200): Http => async () => ({ status, json, text: JSON.stringify(json), headers: { get: () => null } });
  const agent = { 1716: { tokenId: '1716', ownerAccount: 'O', status: 'Active', agentUri: 'https://qhands.vercel.app/a.json', agentWallet: 'W'.repeat(50), metadataHashHex: 'c'.repeat(64) } };
  it('registry: badge valid + registry agrees + wallet bound = exit 0', async () => {
    const m = mk({}, fakeChain({}, { agents: agent }), httpOf(badge()));
    expect(await run(['registry', '1716'], m.d)).toBe(0); expect(m.out.join('\n')).toMatch(/wallet binding/);
  });
  it('registry: a badge answered for another network than asked is a FAIL (mainnet-mismatch fixture)', async () => {
    const m = mk({}, fakeChain({}, { offline: true }), httpOf(badge({ network: 'testnet', queried_network: 'mainnet', issues: [{ severity: 'warning', field: 'network' }] })));
    expect(await run(['registry', '1716', '--network', 'mainnet'], m.d)).toBe(1);
    expect(m.out.join('\n')).toMatch(/FAIL badge check answered for mainnet/);
  });
  it('registry: owner or card hash disagreement with the contract fails; the badge service failing its own RPC is not a failure', async () => {
    expect(await run(['registry', '1716'], mk({}, fakeChain({}, { agents: { 1716: { ...agent[1716], ownerAccount: 'X' } } }), httpOf(badge())).d)).toBe(1);
    expect(await run(['registry', '1716'], mk({}, fakeChain({}, { agents: agent }), httpOf(badge({ badge_valid: false, issues: [{ field: 'on_chain', message: 'on-chain lookup failed: chain RPC failed' }] }))).d)).toBe(0);
  });
  it('registry --sample writes token ids and verdicts only', async () => {
    let written = ''; const m = mk({}, fakeChain({}, { agents: agent }), httpOf(badge())); m.d.writeFile = (_p, t) => { written = t; };
    expect(await run(['registry', '--sample', '1716', '1722', '--out', 's.json'], m.d)).toBe(0);
    const j = JSON.parse(written); expect(j.results.map((r: any) => r.token)).toEqual(['1716', '1722']);
    expect(written).not.toMatch(/owner|https?:/i);
  });
  it('mainnet --dry: badge mismatch = FAIL, contract-bound checks = NEEDS DEPLOY, nothing written; mainnet without --dry is refused', async () => {
    const rows = await mainnetDry(fakeChain({}), httpOf(badge({ network: 'testnet', queried_network: 'mainnet' })));
    expect(rows.find(r => r.id === 'L6')?.mainnet).toBe('FAIL'); expect(rows.find(r => r.id === 'L7b')?.mainnet).toBe('NEEDS DEPLOY');
    expect(rows.filter(r => r.id === 'M1' || r.id === 'M2').every(r => r.mainnet === 'PASS')).toBe(true);
    const other = await mainnetDry(fakeChain({}), httpOf(badge({ network: 'mainnet', agent_uri: 'https://example.org/other.json' })));
    expect(other.find(r => r.id === 'L6')?.why).toMatch(/not registered on mainnet/);
    expect(await run(['claims', '--network', 'mainnet'], mk({}, fakeChain({})).d)).toBe(2);
    expect(await run(['claims', '--network', 'mainnet', '--dry'], mk({}, fakeChain({}), httpOf(badge())).d)).toBe(0);
  });
});

describe('qhands-verify 0.2: claims', () => {
  it('lists exactly 21 claims (L1-L20 and L7b)', () => { expect(CLAIM_IDS).toHaveLength(21); });
  it('the made-up-hash control fails when a reader "finds" it; network errors are UNKNOWN; hooks are SKIP; --json carries the summary', async () => {
    const down: Http = async () => { throw net(); };
    const rows = await runClaims({ http: down, chain: fakeChain({}, { findAll: true }) }, { only: ['C0', 'L1', 'L21'] });
    expect(rows.map(r => r.verdict)).toEqual(['FAIL', 'UNKNOWN', 'UNKNOWN']);
    const ok = await runClaims({ http: async () => ({ status: 200, json: {}, text: '{}', headers: { get: () => null } }), chain: fakeChain({}) }, { only: ['C0', 'L21', 'L22', 'L23'] });
    expect(ok.map(r => r.verdict)).toEqual(['PASS', 'SKIP', 'SKIP', 'SKIP']); expect(summarize(ok).fail).toBe(0);
    const m = mk({}, fakeChain({}, { findAll: true })); m.d.http = down;
    expect(await run(['claims', '--only', 'C0', '--json'], m.d)).toBe(1);
    const j = JSON.parse(m.out.join('\n')); expect(j.summary.fail).toBe(1); expect(j.rows[0].id).toBe('C0'); expect(BOGUS_TX).toMatch(/^[0-9a-f]{64}$/);
  });
  it('L10 runs the refund chain of T-a3509b4611 and fails on a tampered refund', async () => {
    const h = (p: any): Http => async url => ({ status: url.includes('/proof/T-a3509b4611') ? 200 : 404, json: p, text: '', headers: { get: () => null } });
    expect((await runClaims({ http: h(refundedPage), chain: fakeChain(refundedChain) }, { only: ['L10'] }))[0]!.verdict).toBe('PASS');
    const c = clone(refundedChain); c.txs['53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50'].transfers[0].memo = 'QHR3:T-x';
    expect((await runClaims({ http: h(refundedPage), chain: fakeChain(c) }, { only: ['L10'] }))[0]!.verdict).toBe('FAIL');
  });
  it('L7 reads view_config and checks the verifier and the pause flag', async () => {
    const cfg = (verifier: string, paused: number) => Buffer.concat([u64(12802), u64(0), Buffer.alloc(32, 1), acct(verifier), Buffer.from([paused]), u64(33)]).toString('hex');
    const V = '3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP';
    expect(parseViewConfig(cfg(V, 0))).toMatchObject({ registry: '<12802,0>', verifier: V, paused: false, nextTaskId: '33' });
    const http: Http = async () => ({ status: 200, json: {}, text: '', headers: { get: () => null } });
    expect((await runClaims({ http, chain: fakeChain({ viewConfig: { '<13225,0>': cfg(V, 0) } }) }, { only: ['L7'] }))[0]!.verdict).toBe('PASS');
    expect((await runClaims({ http, chain: fakeChain({ viewConfig: { '<13225,0>': cfg(V, 1) } }) }, { only: ['L7'] }))[0]!.verdict).toBe('FAIL');
  });
});

describe('qhands-verify 0.2: reconcile', () => {
  const E = '4qdbuKVCS6pN2d1HRnAd7p7yFp1TJWK6AuxaD853ahmXrF4FFa', F = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ';
  const audit = { rows: [{ task: 'T-a3509b4611', custodyVersion: 3, escrow: E, wageMicro: '1000000', fundedMicro: '1000000', fundTx: '44d85141cceb79fa333d5fed958cbde6a9ce2cc1394094ec67f1de745e325c5b', releaseTx: null, refundTx: '53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50', attestTx: '14a6e2d37c96dd603ceac32b4d0a44baa0764121d1d8bdacbdbb3c01560eebe5' }] };
  const tasks = { tasks: [{ id: 'T-a3509b4611', agentAccount: F }] };
  const http: Http = async url => { const j = url.endsWith('/audit') ? audit : tasks; return { status: 200, json: j, text: '', headers: { get: () => null } }; };
  it('a matching ledger has no mismatch; a redirected refund and a wrong fund amount are printed', async () => {
    expect((await reconcile('http://x', fakeChain(refundedChain), http)).mismatches).toEqual([]);
    const c = clone(refundedChain); c.txs['53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50'].transfers[0].to = '3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP';
    c.txs['44d85141cceb79fa333d5fed958cbde6a9ce2cc1394094ec67f1de745e325c5b'].transfers[0].amountMicro = '5';
    const r = await reconcile('http://x', fakeChain(c), http); expect(r.mismatches.map(m => m.what)).toEqual(expect.arrayContaining(['refund recipient', 'fund amount']));
    const m = mk({}, fakeChain(c), http); expect(await run(['reconcile', '--api', 'http://x'], m.d)).toBe(1);
    expect((await reconcile('http://x', fakeChain(refundedChain, { offline: true }), http)).unread).toEqual([{ task: 'T-a3509b4611', what: 'escrow keys' }]);
  });
});

describe('qhands-verify 0.2: pure readers', () => {
  it('wallet-proxy and node answers become the same TxRead; absent is not found', () => {
    const w = txFromWalletProxy({ status: 'finalized', outcome: 'success', sender: 'S', to: 'T', tokenAmount: { value: '7' }, tokenId: 'EUDemo', memo: '71514852333a542d61333530396234363131', trace: [{ type: 'updated', address: { index: 13232, subindex: 0 }, receiveName: 'qhands_policy.attest_refund', message: '1F00' }] });
    expect(w).toMatchObject({ found: true, ok: true, transfers: [{ from: 'S', to: 'T', amountMicro: '7', memo: 'QHR3:T-a3509b4611' }], updates: [{ contract: '<13232,0>', paramHex: '1f00' }] });
    expect(txFromWalletProxy({ status: 'absent' }).found).toBe(false);
    const n = txFromBlockItem({ status: 'finalized', outcome: { blockHash: 'bb', summary: { sender: { address: 'S' }, events: [{ tag: 'TokenTransfer', from: { address: 'S' }, to: { address: 'T' }, amount: { value: 7n }, tokenId: 'EUDemo', memo: '71514852333a542d61333530396234363131' }, { tag: 'Updated', address: { index: 13232n, subindex: 0n }, receiveName: 'qhands_policy.attest_refund' }] } } });
    expect(n).toMatchObject({ found: true, ok: true, transfers: [{ to: 'T', amountMicro: '7', memo: 'QHR3:T-a3509b4611' }], updates: [{ contract: '<13232,0>', receiveName: 'qhands_policy.attest_refund' }] });
    expect(txFromBlockItem({ status: 'finalized', outcome: { summary: { rejectReason: { tag: 'x' } } } }).ok).toBe(false);
    expect(cborText('6141')).toBe('A'); expect(cborText('zz')).toBeNull();
  });
  it('view_task parsing, wage parsing and the token address of 1716', () => {
    expect(parseViewTask(viewTaskHex(refundedChain.viewTask))).toMatchObject({ status: 'Refunded', wage: '1000000', escrow: refundedChain.viewTask.escrow });
    expect(wageMicro('1.000000 EUDemo (test wage token)')).toBe('1000000'); expect(wageMicro('2.5')).toBe('2500000');
    expect(tokenAddress(1716, 12802)).toBe('JyP9XHSN14FyNf5JMmunJ');
  });
});

describe('status-branch secret scan', () => {
  const tool = resolve(here, '../tools/status-scan.mjs');
  const scan = (text: string, allow = '') => {
    const d = mkdtempSync(join(tmpdir(), 'scan-')); writeFileSync(join(d, 'a.txt'), allow); writeFileSync(join(d, 'out.log'), text);
    try { return { code: 0, out: execFileSync(process.execPath, [tool, '--allow', join(d, 'a.txt'), join(d, 'out.log')], { stdio: 'pipe' }).toString() }; }
    catch (e: any) { return { code: e.status as number, out: String(e.stdout) + String(e.stderr) }; }
  };
  const fakeHex = 'f'.repeat(64);
  it('a clean claims log passes; an allow-listed public hash passes', () => {
    expect(scan('PASS    L1   The API is up\n        hands-api\n').code).toBe(0);
    expect(scan(`card ${fakeHex}\n`, `${fakeHex}  # public\n`).code).toBe(0);
  });
  const planted: [string, string][] = [
    ['a planted fake GitHub token', 'detail: ghp_' + 'A1'.repeat(18)],
    ['a planted fine-grained token', 'github_pat_' + '1'.repeat(30)],
    ['an unlisted 64-hex value', `key ${'1'.repeat(64)}`],
    ['a QHANDS_ assignment', 'QHANDS_CRED_KEY_0=' + '2'.repeat(10)],
    ['a *_SECRET assignment', 'VERIFIER_HMAC_SECRET=abc'],
    ['a bearer header', 'authorization: Bearer abc.def'],
    ['a 12-word lowercase line', 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima'],
  ];
  for (const [name, text] of planted) it(`fails on ${name}, without printing it`, () => {
    const r = scan(`PASS L1 ok\n${text}\n`); expect(r.code).toBe(1); expect(r.out).toMatch(/out\.log:2/); expect(r.out).not.toContain(text.slice(-12));
  });
});
