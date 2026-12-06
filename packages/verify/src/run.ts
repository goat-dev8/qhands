import { readFileSync } from 'node:fs';
import { verifyDay, recordHash, anchorMemo, hybridVerifyDetailed, envelopeHash, verifyQSeal, sealId, verifyInclusion, verifyDayRootSig, type DayBundle, type QSeal } from '@qhands/receipt';

export type Check = { name: string; ok: boolean; detail?: string };
export interface AnchorRead { found: boolean; matches: boolean; blockHash?: string }
/** Everything that touches the network is injected so the logic is testable offline. */
export interface Deps {
  fetch: (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  readAnchor: (txHash: string, expectedDataHex: string, node?: string) => Promise<AnchorRead>;
  verifyEscrow: (account: string, keys: Record<string, string>, node?: string, version?: number) => Promise<{ matchesDesign: boolean; credentialThreshold: number; keyIndexes: number[] }>;
  log: (line: string) => void; err: (line: string) => void;
}

export const USAGE = `qhands-verify: re-check QHands claims yourself. No keys, no account, no trust in the QHands API. Concordium TESTNET only.
  qhands-verify day <YYYY-MM-DD> [--api URL | --file bundle.json] [--chain] [--history-key SHA256] [--service-key SHA256]
  qhands-verify seal <YYYY-MM-DD> <sealId> [--api URL] [--chain]      inclusion proof of one sealed event in a day root
  qhands-verify task <T-id> [--api URL | --file proof.json] [--chain] [--service-key SHA256]   receipts, Q-Seals and anchor of one task
  qhands-verify receipt <receipt-envelope.json> [--chain TXHASH] [--ed25519-pk HEX] [--mldsa-sha256 HEX]
  qhands-verify escrow <account> --agent HEX --worker HEX --verifier-a HEX --verifier-b HEX [--worker-b HEX]   custody v1 (4 keys, threshold 3) or v2 (with --worker-b: 5 keys, threshold 4)
  qhands-verify escrow <account> --custody v3 --worker HEX --worker-b HEX --verifier-a HEX --verifier-b HEX   custody v3 (4 keys, threshold 4, no agent key; also detected when --agent is omitted and --worker-b is given)
Every command that reads the chain accepts --grpc host:port (or $QHANDS_GRPC) for another testnet node; the default is grpc.testnet.concordium.com:20000.
Exit code 0 only when every check passes; 2 on usage or network errors. API default: $QHANDS_API_URL or https://qhands-api.onrender.com`;

const DEFAULT_API = 'https://qhands-api.onrender.com';
export const HND1 = '484e4431'; // "HND1": receipt anchor prefix, followed by the 32-byte envelope hash

export async function run(argv: string[], d: Deps, env: Record<string, string | undefined> = process.env): Promise<number> {
  const cmd = argv[0]; const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const has = (n: string) => argv.includes(n);
  const api = () => (flag('--api') ?? env.QHANDS_API_URL ?? DEFAULT_API).replace(/\/$/, '');
  const report = (checks: Check[], okText: string): number => {
    for (const c of checks) d.log(`${c.ok ? 'OK  ' : 'FAIL'} ${c.name}${c.detail ? '  (' + c.detail + ')' : ''}`);
    const ok = checks.length > 0 && checks.every(c => c.ok); d.log(ok ? okText : 'VERIFICATION FAILED'); return ok ? 0 : 1;
  };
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
      if (!env) checks.push({ name: 'the task has a signed receipt', ok: false, detail: `status ${page.status}` });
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
      return report(checks, 'TASK RECEIPTS VERIFIED');
    }
    if (cmd === 'receipt' && argv[1]) {
      const env = JSON.parse(readFileSync(argv[1], 'utf8'));
      const v = hybridVerifyDetailed(env, { ed25519Pk: flag('--ed25519-pk'), mldsa65PkSha256: flag('--mldsa-sha256') });
      const checks: Check[] = [{ name: 'Ed25519 signature', ok: v.ed25519 }, { name: 'ML-DSA-65 signature', ok: v.mldsa65 }];
      const hash = envelopeHash(env); d.log(`envelope sha256 ${hash}`);
      const tx = flag('--chain'); if (tx) checks.push(...await anchorCheck('chain: anchor RegisterData equals "HND1" + envelope hash', tx, HND1 + hash));
      return report(checks, 'RECEIPT VERIFIED');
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
