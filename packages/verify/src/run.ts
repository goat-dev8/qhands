import { readFileSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import type { ChainReader, Network } from './chain.js';
import { runClaims, summarize, formatRows, httpGet, CLAIM_IDS, type Http, type Row } from './claims.js';
import { mainnetDry } from './mainnet.js';
import { registryCheck, sampleJson } from './registry.js';
import { reconcile } from './reconcile.js';
import { refundChecks, consentChecks } from './task-chain.js';
import { verifyDay, recordHash, anchorMemo, hybridVerifyDetailed, envelopeHash, verifyQSeal, sealId, verifyInclusion, verifyDayRootSig, type DayBundle, type QSeal } from '@qhands/receipt';

export type Check = { name: string; ok: boolean; detail?: string; skip?: string };
export const VERSION = '0.2.0';
export interface AnchorRead { found: boolean; matches: boolean; blockHash?: string }
/** Everything that touches the network is injected so the logic is testable offline. */
export interface Deps {
  fetch: (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  readAnchor: (txHash: string, expectedDataHex: string, node?: string) => Promise<AnchorRead>;
  verifyEscrow: (account: string, keys: Record<string, string>, node?: string, version?: number) => Promise<{ matchesDesign: boolean; credentialThreshold: number; keyIndexes: number[] }>;
  log: (line: string) => void; err: (line: string) => void;
  /** 0.2 commands: full HTTP and a chain reader per network (node first, wallet-proxy REST for transaction reads) */
  http?: Http;
  chain?: (network: Network, grpc?: string) => ChainReader;
  writeFile?: (path: string, text: string) => void;
  now?: () => number;
}

export const USAGE = `qhands-verify: re-check QHands claims yourself. No keys, no account, no trust in the QHands API. Concordium TESTNET only.
  qhands-verify day <YYYY-MM-DD> [--api URL | --file bundle.json] [--chain] [--history-key SHA256] [--service-key SHA256]
  qhands-verify seal <YYYY-MM-DD> <sealId> [--api URL] [--chain]      inclusion proof of one sealed event in a day root
  qhands-verify task <T-id> [--api URL | --file proof.json] [--chain] [--strict] [--service-key SHA256]   released: receipt, Q-Seals, anchor; refunded: the refund chain; consent links when present
  qhands-verify receipt <receipt-envelope.json> [--chain TXHASH] [--ed25519-pk HEX] [--mldsa-sha256 HEX]
  qhands-verify escrow <account> --agent HEX --worker HEX --verifier-a HEX --verifier-b HEX [--worker-b HEX]   custody v1 (4 keys, threshold 3) or v2 (with --worker-b: 5 keys, threshold 4)
  qhands-verify claims [--json] [--only L1,L8] [--registry-sample file.json]   all 21 public claims of the testnet deployment, plus a made-up-hash control (exit 1 on any FAIL)
  qhands-verify claims --network mainnet --dry [--json]   which checks would pass on mainnet today and which need a deploy (read-only)
  qhands-verify registry <token> [--network testnet|mainnet] [--json]   registry record, wallet binding and badge verdict (a network mismatch fails)
  qhands-verify registry --sample <token...> [--out file.json] [--network testnet|mainnet]   badge verdicts of several tokens (token ids and verdicts only)
  qhands-verify reconcile [--api URL] [--json]   re-derives every hosted task's fund, release, refund and escrow keys from the chain
  qhands-verify escrow <account> --custody v3 --worker HEX --worker-b HEX --verifier-a HEX --verifier-b HEX   custody v3 (4 keys, threshold 4, no agent key; also detected when --agent is omitted and --worker-b is given)
Every command that reads the chain accepts --grpc host:port (or $QHANDS_GRPC) for another node; the default is grpc.testnet.concordium.com:20000.
Transaction reads fall back to the public wallet-proxy REST API when the node is unreachable or rate-limits. SKIP = a node-only check that could not run (--strict turns it into exit 2).
Exit code 0 only when every check passes; 1 on a failed check; 2 on usage or network errors. API default: $QHANDS_API_URL or https://qhands-api.onrender.com`;

const DEFAULT_API = 'https://qhands-api.onrender.com';
export const HND1 = '484e4431'; // "HND1": receipt anchor prefix, followed by the 32-byte envelope hash

export async function run(argv: string[], d: Deps, env: Record<string, string | undefined> = process.env): Promise<number> {
  const cmd = argv[0]; const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const has = (n: string) => argv.includes(n);
  const api = () => (flag('--api') ?? env.QHANDS_API_URL ?? DEFAULT_API).replace(/\/$/, '');
  const report = (checks: Check[], okText: string): number => {
    for (const c of checks) d.log(`${c.skip ? 'SKIP' : c.ok ? 'OK  ' : 'FAIL'} ${c.name}${c.skip ? '  (' + c.skip + ')' : c.detail ? '  (' + c.detail + ')' : ''}`);
    const ok = checks.length > 0 && checks.every(c => c.ok); const skipped = checks.filter(c => c.skip).length;
    if (ok && skipped && has('--strict')) { d.log(`${skipped} check(s) skipped and --strict is set`); return 2; }
    d.log(ok ? okText + (skipped ? ` (${skipped} node-only check(s) skipped)` : '') : 'VERIFICATION FAILED'); return ok ? 0 : 1;
  };
  const network = (): Network => { const n = flag('--network') ?? 'testnet'; if (n !== 'testnet' && n !== 'mainnet') throw new Error('--network must be testnet or mainnet'); return n; };
  const need02 = () => { if (!d.http || !d.chain) throw new Error('this command needs the network (http and chain readers)'); return { http: d.http, chain: d.chain }; };
  const listFlag = (n: string) => (flag(n) ?? '').split(',').map(x => x.trim()).filter(Boolean);
  const getJson = async (url: string): Promise<unknown> => { const r = await d.fetch(url); if (!r.ok) throw new Error(`${url} answered ${r.status}`); return r.json(); };
  const anchorCheck = async (name: string, tx: string, dataHex: string, block?: string): Promise<Check[]> => {
    const rb = await d.readAnchor(tx, dataHex, flag('--grpc'));
    return [{ name, ok: rb.found && rb.matches, detail: tx }, ...(block ? [{ name: 'chain: anchor block hash equals the bundle', ok: rb.blockHash === block }] : [])];
  };
  try {
    if (cmd === 'day' && argv[1]) {
      const bundle = (flag('--file') ? JSON.parse(readFileSync(flag('--file')!, 'utf8')) : await getJson(`${api()}/history/${argv[1]}`)) as DayBundle;
      const v = verifyDay(bundle, { pinnedHistoryKeySha256: flag('--history-key'), pinnedServiceMldsaSha256: flag('--service-key') });
      const extra: Check[] = [{ name: `bundle is for ${argv[1]}`, ok: bundle.signed?.record?.date === argv[1] }];
      if (has('--chain')) {
        if (!bundle.anchor?.txHash) extra.push({ name: 'day root is anchored on chain', ok: false, detail: 'no anchor in the bundle' });
        else extra.push(...await anchorCheck('chain: RegisterData equals "QH1R" + record hash', bundle.anchor.txHash, Buffer.from(anchorMemo(bundle.signed)).toString('hex'), bundle.anchor.blockHash));
      }
      d.log(`record hash ${recordHash(bundle.signed)}`);
      return report([...v.checks, ...extra], 'DAY VERIFIED (no Ed25519 trusted)');
    }
    if (cmd === 'seal' && argv[1] && argv[2]) {
      const p = await getJson(`${api()}/history/${argv[1]}/proof/${argv[2]}`) as { sealId: string; seal: QSeal; inclusion: { index: number; size: number; path: string[] }; signedRoot: DayBundle['signed']; anchor?: { txHash: string; blockHash?: string } | null };
      const checks: Check[] = [
        { name: 'the seal hashes to the requested id', ok: sealId(p.seal) === argv[2].toLowerCase() },
        { name: 'the seal ML-DSA-65 half verifies', ok: verifyQSeal(p.seal, { mldsa65PkSha256: flag('--service-key') }).mldsa65 },
        { name: 'inclusion path recomputes to the signed Merkle root', ok: verifyInclusion(argv[2], p.inclusion, p.signedRoot.record.merkleRoot) },
        { name: `day root signature verifies (SLH-DSA)`, ok: verifyDayRootSig(p.signedRoot, flag('--history-key')) },
      ];
      if (has('--chain')) { if (!p.anchor?.txHash) checks.push({ name: 'day root is anchored on chain', ok: false }); else checks.push(...await anchorCheck('chain: day root anchor matches', p.anchor.txHash, Buffer.from(anchorMemo(p.signedRoot)).toString('hex'), p.anchor.blockHash)); }
      return report(checks, 'SEAL INCLUDED IN THE SIGNED DAY ROOT');
    }
    if (cmd === 'task' && argv[1]) {
      const page = (flag('--file') ? JSON.parse(readFileSync(flag('--file')!, 'utf8')) : await getJson(`${api()}/proof/${argv[1]}?live=0`)) as any;
      const checks: Check[] = [{ name: `proof page is for ${argv[1]}`, ok: page.taskId === argv[1] }];
      const env = page.receipt?.envelope;
      if (page.status === 'refunded') {
        // a refunded task has no completion receipt by design: it is verified by its refund chain instead
        checks.push({ name: 'a refund transaction is recorded', ok: /^[0-9a-f]{64}$/.test(page.txs?.refund?.hash ?? page.txs?.refund ?? ''), detail: (page.txs?.refund?.hash ?? '').slice(0, 10) || undefined });
        if (has('--chain')) checks.push(...await refundChecks(page, need02().chain(network(), flag('--grpc'))));
      } else if (!env) checks.push({ name: 'the task has a signed receipt', ok: false, detail: `status ${page.status}` });
      else {
        const v = hybridVerifyDetailed(env, { mldsa65PkSha256: flag('--service-key') });
        checks.push({ name: 'receipt Ed25519 signature', ok: v.ed25519 }, { name: 'receipt ML-DSA-65 signature', ok: v.mldsa65 });
        const want = HND1 + envelopeHash(env);
        checks.push({ name: 'recorded anchor data equals "HND1" + hash of the receipt envelope', ok: page.hashes?.anchoredData === want });
        const tx = page.txs?.anchor?.hash as string | undefined;
        if (has('--chain')) { if (!tx) checks.push({ name: 'receipt is anchored on chain', ok: false, detail: 'no anchor tx' }); else checks.push(...await anchorCheck('chain: anchor RegisterData equals "HND1" + receipt envelope hash', tx, want)); }
      }
      const seals: Array<{ id: string; envelope: QSeal }> = page.qseals ?? [];
      const bad = seals.filter(s => sealId(s.envelope) !== s.id || !verifyQSeal(s.envelope, { mldsa65PkSha256: flag('--service-key') }).ok);
      checks.push({ name: `every Q-Seal verifies, Ed25519 and ML-DSA-65 (${seals.length - bad.length}/${seals.length})`, ok: seals.length > 0 && bad.length === 0 });
      if (page.status === 'released') checks.push({ name: 'a release transaction is recorded', ok: !!page.txs?.release?.hash, detail: page.txs?.release?.hash });
      if (has('--chain') && d.http && d.chain) {
        const c = await consentChecks(page, d.chain(network(), flag('--grpc')), httpGet(d.http), network());
        if (!c.used) d.log('consent: not used (this task carries no consent transaction)'); else checks.push(...c.checks);
      }
      return report(checks, page.status === 'refunded' ? 'TASK REFUND VERIFIED' : 'TASK RECEIPTS VERIFIED');
    }
    if (cmd === 'receipt' && argv[1]) {
      const env = JSON.parse(readFileSync(argv[1], 'utf8'));
      const v = hybridVerifyDetailed(env, { ed25519Pk: flag('--ed25519-pk'), mldsa65PkSha256: flag('--mldsa-sha256') });
      const checks: Check[] = [{ name: 'Ed25519 signature', ok: v.ed25519 }, { name: 'ML-DSA-65 signature', ok: v.mldsa65 }];
      const hash = envelopeHash(env); d.log(`envelope sha256 ${hash}`);
      const tx = flag('--chain'); if (tx) checks.push(...await anchorCheck('chain: anchor RegisterData equals "HND1" + envelope hash', tx, HND1 + hash));
      return report(checks, 'RECEIPT VERIFIED');
    }
    if (cmd === 'claims') {
      const { http, chain } = need02(); const t0 = (d.now ?? Date.now)(); const json = has('--json');
      if (network() === 'mainnet') {
        if (!has('--dry')) throw new Error('mainnet runs only as --dry: nothing of QHands is deployed on mainnet');
        const rows = await mainnetDry(chain('mainnet', flag('--grpc')), http);
        if (json) d.log(JSON.stringify({ tool: 'qhands-verify', version: VERSION, command: 'claims --network mainnet --dry', elapsedMs: (d.now ?? Date.now)() - t0, rows }, null, 2));
        else { for (const r of rows) d.log(`${r.mainnet.padEnd(12)} ${r.id.padEnd(4)} ${r.check}\n${' '.repeat(18)}${r.why}`); d.log(`\nmainnet dry run: ${rows.filter(r => r.mainnet === 'PASS').length} pass today, ${rows.filter(r => r.mainnet === 'NEEDS DEPLOY').length} need a deploy, ${rows.filter(r => r.mainnet === 'FAIL').length} fail, ${rows.filter(r => r.mainnet === 'UNKNOWN').length} unknown. Read-only: nothing was sent.`); }
        return 0;
      }
      const sampleFile = flag('--registry-sample');
      const rows: Row[] = await runClaims({ http, chain: chain('testnet', flag('--grpc')), live: { api: api(), ...(flag('--web') ? { web: flag('--web')! } : {}) }, registrySample: sampleFile ? JSON.parse(readFileSync(sampleFile, 'utf8')) : undefined }, { only: listFlag('--only') });
      const sum = summarize(rows); const elapsedMs = (d.now ?? Date.now)() - t0;
      if (json) d.log(JSON.stringify({ tool: 'qhands-verify', version: VERSION, command: 'claims', network: 'testnet', claimIds: CLAIM_IDS, startedAt: new Date(t0).toISOString(), elapsedMs, summary: sum, rows }, null, 2));
      else { for (const l of formatRows(rows)) d.log(l); d.log(`\nclaims  ${sum.pass} PASS, ${sum.fail} FAIL, ${sum.unknown} UNKNOWN, ${sum.skip} SKIP  (${sum.claims} claims + control + hooks, ${Math.round(elapsedMs / 1000)} s)`); }
      return sum.fail ? 1 : 0;
    }
    if (cmd === 'registry' && argv[1]) {
      const { http, chain } = need02(); const net = network(); const c = chain(net, flag('--grpc'));
      if (argv[1] === '--sample') {
        const ids = argv.slice(2).filter(x => /^\d+$/.test(x)); if (!ids.length) throw new Error('registry --sample needs token ids');
        const results = []; for (const id of ids) results.push(await registryCheck(id, net, c, http));
        const out = flag('--out') ?? 'registry-sample.json'; const text = JSON.stringify(sampleJson(results, new Date((d.now ?? Date.now)())), null, 2) + '\n';
        (d.writeFile ?? writeFileSync)(out, text);
        for (const r of results) d.log(`${r.verdict.padEnd(8)} token ${r.token}`); d.log(`wrote ${out} (${results.length} tokens, ids and verdicts only)`); return 0;
      }
      const r = await registryCheck(argv[1], net, c, http);
      if (has('--json')) d.log(JSON.stringify(r, null, 2));
      d.log(`token ${r.token} on ${net}, registry ${r.registry}, badge address ${r.address}`);
      return report(r.checks, r.verdict === 'unknown' ? 'REGISTRY NOT READABLE (nothing failed)' : 'REGISTRY AND BADGE VERIFIED');
    }
    if (cmd === 'reconcile') {
      const { http, chain } = need02();
      const r = await reconcile(api(), chain('testnet', flag('--grpc')), http);
      if (has('--json')) d.log(JSON.stringify(r, null, 2));
      for (const m of r.mismatches) d.log(`MISMATCH ${m.task}  ${m.what}: ${m.detail}`);
      for (const u of r.unread) d.log(`UNREAD   ${u.task}  ${u.what} (node not reachable)`);
      d.log(`reconcile: ${r.checked} of ${r.tasks} ledger tasks re-derived from the chain, ${r.mismatches.length} mismatch(es), ${r.unread.length} read(s) skipped`);
      return r.mismatches.length ? 1 : 0;
    }
    if (cmd === 'escrow' && argv[1]) {
      const need = (n: string) => { const v = flag(n); if (!v) throw new Error(`missing ${n}`); return v; };
      const named = flag('--custody')?.toLowerCase().replace(/^v/, '');
      if (named !== undefined && !['1', '2', '3'].includes(named)) throw new Error('--custody must be v1, v2 or v3');
      const version = named ? Number(named) : !flag('--agent') && flag('--worker-b') ? 3 : flag('--worker-b') ? 2 : 1;
      if (version === 3 && flag('--agent')) throw new Error('custody v3 has no agent key: drop --agent (or use --custody v2)');
      const keys = version === 3
        ? { worker: need('--worker'), workerB: need('--worker-b'), verifierA: need('--verifier-a'), verifierB: need('--verifier-b') }
        : { agent: need('--agent'), worker: need('--worker'), verifierA: need('--verifier-a'), verifierB: need('--verifier-b'), ...(version === 2 ? { workerB: need('--worker-b') } : {}) };
      const r = await d.verifyEscrow(argv[1], keys, flag('--grpc'), version);
      const shape = version === 3 ? '4 of 4 keys, no agent key' : version === 2 ? '4 of 5 keys' : '3 of 4 keys';
      return report([{ name: `custody v${version}: credential threshold ${shape}, key at each index equals the expected key`, ok: r.matchesDesign, detail: `credential threshold ${r.credentialThreshold}, keys ${r.keyIndexes.join(',')}` }], 'ESCROW STRUCTURE VERIFIED');
    }
  } catch (e) { d.err('error: ' + (e instanceof Error ? e.message : String(e))); return 2; }
  d.err(USAGE); return 2;
}
