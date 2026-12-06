import { resolve } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { readTransfer, getAccountState, readPolicyTx, withPolicyInstance, viewTask, REPO_ROOT, EXPLORER_TX, formatEUDemo, safeErr, parseAttestMemo } from '@qhands/chain';
import { hybridVerifyDetailed, pqKeyHash } from '@qhands/receipt';
import type { Hands } from '../service.js';
import { classifyOutflow, evidenceHashes, KNOWN_FLAGS, reportHash, type OutflowFact, type WatchedTask, type WatchReaders, type Classified } from './watcher.js';

/** Plain labels for tasks that need one (shown on /audit and on the task's proof page). */
export const TASK_LABELS: Record<string, string> = {
  'T-a67d23b7e6': 'Refund decision recorded on the contract (attest_refund 14711f0f4c04f9bc48a932dd735137f9615edecc8196912ce767ba035327ab53). The hirer key of this team test task was on a driver machine that stopped, so the refund transfer was not signed; 1 EUDemo test token remains in this custody v1 escrow. Past deadline, not active.',
};

export interface LedgerRow {
  task: string; custodyVersion: number | null; status: string; displayStatus: string; escrow: string | null; wageMicro: string; wage: string;
  fundTx: string | null; releaseTx: string | null; refundTx: string | null; attestTx: string | null; policyTaskId: string | null; policyInstance: string | null;
  fundedMicro: string; outMicro: string; balanceMicro: string | null; reconciles: boolean | null;
  receipt: { present: boolean; signaturesOk: boolean | null; anchored: boolean }; watcher: 'matched' | 'flagged' | 'none' | 'unread'; label: string | null; deadline: string; agentToken: string;
}
export interface WatchOutflow extends OutflowFact { task: string | null; escrow: string; classification: Classified['status']; reason: string; decision?: Classified['decision']; explorer: string; source: 'task book' | 'evidence files' }
export interface AuditReport {
  generatedAt: string; network: 'concordium-testnet'; token: 'EUDemo (test token)';
  rows: LedgerRow[];
  totals: { tasks: number; fundedMicro: string; releasedMicro: string; refundedMicro: string; stillInEscrowMicro: string; flaggedOutMicro: string; flaggedScope: string; unexplainedMicro: string; reconciles: boolean; formula: string; faucetAllowanceMicro: string };
  watcher: { scope: string; escrowsWatched: number; outflowsRead: number; matched: number; flagged: number; flaggedOutflows: WatchOutflow[]; method: string; limits: string[]; reportSha256: string };
  unread: string[];
}

/** Allow-listing an account on the EUDemo faucet credits it 100 EUDemo. Every escrow holds that allowance next to the locked wage; it is not wage money. */
export const FAUCET_ALLOWANCE_MICRO = 100_000_000n;
/** Funded escrows hold the 100 EUDemo faucet allowance next to the wage; an escrow that was never funded holds nothing, so nothing is subtracted for it. */
export const netOfAllowance = (bal: bigint): bigint => (bal >= FAUCET_ALLOWANCE_MICRO ? bal - FAUCET_ALLOWANCE_MICRO : bal);

/** Suffix for an outflow found only in the evidence files. Known probes carry their own dated reason (KNOWN_FLAGS); any other one is described without claiming a date. */
export const evidenceNote = (tx: string, inTaskBook: boolean, source: string): string =>
  !inTaskBook && source === 'evidence files' && !KNOWN_FLAGS[tx] ? ' Listed, not hidden: a test transfer out of an escrow named in an evidence file, not a task-book task, so no contract decision backs it (see the evidence file for its date and purpose).' : '';

const readers = (h: Hands): WatchReaders => ({
  readAttest: async tx => { try { const r = await readPolicyTx(tx); return { ok: r.ok, method: r.method, policyTaskIdParam: r.paramHex && r.paramHex.length >= 16 ? Buffer.from(r.paramHex, 'hex').readBigUInt64LE(0).toString() : null, contract: r.contract ?? null, reject: r.reject }; } catch (e) { return { ok: false, method: null, policyTaskIdParam: null, contract: null, reject: safeErr(e).slice(0, 80) }; } },
  contractStatus: async t => { if (!t.policyTaskId) return null; try { const v = await withPolicyInstance(t.policyInstance, () => viewTask(t.policyTaskId!)); return v.ok ? { status: v.value.status, worker: v.value.worker } : null; } catch { return null; } },
});
void readers;

const txCache = new Map<string, Awaited<ReturnType<typeof readTransfer>> | null>();
async function transferOf(hash: string) {
  if (txCache.has(hash)) return txCache.get(hash)!;
  try { const r = await readTransfer(hash); txCache.set(hash, r); return r; } catch { txCache.set(hash, null); return null; }
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (;;) { const k = i++; if (k >= items.length) return; out[k] = await fn(items[k]); } }));
  return out;
}
/** Escrow accounts named inside the evidence files (keys escrow, escrowAccount, escrowAddress). */
function evidenceEscrows(dir: string): Set<string> {
  const s = new Set<string>();
  try { for (const f of readdirSync(dir)) if (f.endsWith('.json')) for (const m of readFileSync(resolve(dir, f), 'utf8').matchAll(/"escrow(?:Account|Address)?"\s*:\s*"([1-9A-HJ-NP-Za-km-z]{50})"/g)) s.add(m[1]); } catch { /* none */ }
  return s;
}

export async function buildAudit(h: Hands, o: { evidenceDir?: string; now?: () => Date } = {}): Promise<AuditReport> {
  const now = (o.now ?? (() => new Date()))();
  const evDir = o.evidenceDir ?? resolve(REPO_ROOT, 'evidence');
  const tasks = h.book.listTasks().filter(t => t.escrowAccount);
  const byEscrow = new Map<string, typeof tasks[number]>(tasks.map(t => [t.escrowAccount!, t]));
  const watched = (t: typeof tasks[number]): WatchedTask => ({ id: t.id, escrow: t.escrowAccount!, policyTaskId: t.policyTaskId, policyInstance: t.policyInstance ?? null, agentAccount: t.agentAccount, workerAccount: t.workerAccount });
  const rd = readers(h);
  const unread: string[] = [];
  const outflows: WatchOutflow[] = [];
  const classify = async (f: OutflowFact, escrow: string, source: WatchOutflow['source']) => {
    const t = byEscrow.get(escrow);
    const c = await classifyOutflow(f, t ? watched(t) : undefined, rd);
    const note = evidenceNote(f.tx, !!t, source);
    outflows.push({ ...f, task: t?.id ?? null, escrow, classification: c.status, reason: c.reason + note, decision: c.decision, explorer: EXPLORER_TX(f.tx), source });
  };

  // 1. per task: the fund transfer in, the release or refund transfer out
  const rowsRaw = await pool(tasks, 6, async t => {
    const fund = t.fundTx ? await transferOf(t.fundTx) : null;
    if (t.fundTx && !fund) unread.push(`fund tx of ${t.id}`);
    const fundedMicro = fund?.ok ? fund.transfers.filter(x => x.to === t.escrowAccount).reduce((a, x) => a + BigInt(x.amountMicro), 0n) : 0n;
    let out = 0n; let watcher: LedgerRow['watcher'] = t.fundTx ? 'none' : 'none';
    for (const [kind, hash] of [['release', t.releaseTx], ['refund', t.refundTx]] as const) {
      if (!hash) continue;
      const tr = await transferOf(hash);
      if (!tr) { unread.push(`${kind} tx of ${t.id}`); watcher = 'unread'; continue; }
      for (const x of tr.transfers.filter(x => x.from === t.escrowAccount)) {
        const f: OutflowFact = { tx: hash, from: x.from, to: x.to, amountMicro: x.amountMicro, memo: x.memo ?? null, finalizedOk: tr.ok };
        if (tr.ok) out += BigInt(x.amountMicro);
        await classify(f, t.escrowAccount!, 'task book');
        const last = outflows[outflows.length - 1]; if (watcher !== 'flagged' && watcher !== 'unread') watcher = last.classification;
      }
    }
    let bal: bigint | null = null;
    try { const s = await getAccountState(t.escrowAccount!); bal = s.eudemoMicro; } catch { unread.push(`balance of ${t.id} escrow`); }
    return { t, fundedMicro, out, bal, watcher };
  });

  // 2. outflows found in the evidence files from escrows (task book or not) that the task book does not list
  const known = new Set(outflows.map(x => x.tx));
  const escrows = new Set<string>([...byEscrow.keys(), ...evidenceEscrows(evDir)]);
  const cand = [...new Set([...evidenceHashes(evDir), ...Object.keys(KNOWN_FLAGS)])].filter(x => !known.has(x));
  const trs = await pool(cand, 8, async hash => ({ hash, tr: await transferOf(hash) }));
  for (const { hash, tr } of trs) {
    if (!tr) continue;
    for (const x of tr.transfers.filter(x => escrows.has(x.from))) {
      await classify({ tx: hash, from: x.from, to: x.to, amountMicro: x.amountMicro, memo: x.memo ?? null, finalizedOk: tr.ok }, x.from, 'evidence files');
    }
  }

  const view = (t: typeof tasks[number]) => h.view(t);
  const verifyPin = (() => { try { return { mldsa65PkSha256: pqKeyHash(h.keys.mldsa65.publicKey) }; } catch { return null; } })();
  const rows: LedgerRow[] = rowsRaw.map(({ t, fundedMicro, out, bal, watcher }) => {
    const v = view(t);
    let sig: boolean | null = null;
    if (t.receiptJson && verifyPin) { try { sig = hybridVerifyDetailed(JSON.parse(t.receiptJson), verifyPin).ok; } catch { sig = false; } }
    const past = Date.parse(t.deadline) < now.getTime();
    const active = ['posted', 'accepted', 'escrow_funded', 'proof_submitted'].includes(t.status);
    const displayStatus = TASK_LABELS[t.id] ? 'refund decided, not paid out; past deadline' : active && past ? `expired, not released (${t.status})` : t.status;
    const reconciles = bal === null ? null : fundedMicro - out === netOfAllowance(bal);
    return {
      task: t.id, custodyVersion: v.custody?.version ?? null, status: t.status, displayStatus, escrow: t.escrowAccount, wageMicro: t.wageMicro, wage: formatEUDemo(BigInt(t.wageMicro)),
      fundTx: t.fundTx, releaseTx: t.releaseTx, refundTx: t.refundTx, attestTx: t.attestTx, policyTaskId: t.policyTaskId, policyInstance: t.policyInstance ?? null,
      fundedMicro: fundedMicro.toString(), outMicro: out.toString(), balanceMicro: bal === null ? null : bal.toString(), reconciles,
      receipt: { present: !!t.receiptJson || !!t.receiptHash, signaturesOk: sig, anchored: !!t.anchorTx }, watcher: t.fundTx ? watcher : 'none', label: TASK_LABELS[t.id] ?? null, deadline: t.deadline, agentToken: t.agentToken,
    };
  }).reverse();

  const sum = (f: (r: LedgerRow) => string) => rows.reduce((a, r) => a + BigInt(f(r)), 0n);
  const funded = sum(r => r.fundedMicro);
  const matchedOut = outflows.filter(x => x.classification === 'matched' && x.source === 'task book');
  const released = matchedOut.filter(x => x.to !== byEscrow.get(x.escrow)?.agentAccount).reduce((a, x) => a + BigInt(x.amountMicro), 0n);
  const refunded = matchedOut.filter(x => x.to === byEscrow.get(x.escrow)?.agentAccount).reduce((a, x) => a + BigInt(x.amountMicro), 0n);
  const inEscrow = rows.reduce((a, r) => a + (r.balanceMicro === null ? 0n : netOfAllowance(BigInt(r.balanceMicro))), 0n);
  const flaggedTb = outflows.filter(x => x.classification === 'flagged' && x.source === 'task book').reduce((a, x) => a + BigInt(x.amountMicro), 0n);
  const unexplained = funded - released - refunded - flaggedTb - inEscrow;
  const flagged = outflows.filter(x => x.classification === 'flagged').sort((a, b) => Number(!!KNOWN_FLAGS[b.tx]) - Number(!!KNOWN_FLAGS[a.tx]));
  const report: AuditReport = {
    generatedAt: now.toISOString(), network: 'concordium-testnet', token: 'EUDemo (test token)', rows,
    totals: { tasks: rows.length, fundedMicro: funded.toString(), releasedMicro: released.toString(), refundedMicro: refunded.toString(), stillInEscrowMicro: inEscrow.toString(), flaggedOutMicro: flaggedTb.toString(), unexplainedMicro: unexplained.toString(), reconciles: unexplained === 0n && !unread.length, flaggedScope: 'task book only: flagged outflows of the task escrows listed in the ledger above. The watcher list below counts every outflow, including test escrows named only in the evidence files, so its flagged count and total are larger.', formula: 'funded wage (fund transfers read from the chain) = released + refunded + flagged outflows (task book only) + wage still in escrow (escrow balance read from the chain now, minus the 100 EUDemo faucet allowance every funded escrow also holds)', faucetAllowanceMicro: FAUCET_ALLOWANCE_MICRO.toString() },
    watcher: {
      scope: 'all outflows: task-book escrows plus every escrow named in the evidence files (test escrows included). "Flagged" here is wider than the "flagged" total in the ledger, which covers the task book only.',
      escrowsWatched: escrows.size, outflowsRead: outflows.length, matched: outflows.length - flagged.length, flagged: flagged.length, flaggedOutflows: flagged,
      method: 'For every escrow account of the task book and every escrow named in the evidence files, each transfer out is read from the chain (the task\'s release and refund transactions, plus every transaction hash in the evidence files) and matched to a contract decision. Balances are read now; any difference left over is shown as unexplained.',
      limits: ['The node and the public wallet-proxy offer no per-account list of token transfers, so outflows are discovered from the task book and the evidence files, and an unknown outflow from a task-book escrow would show as an unexplained balance difference, not by hash.', 'Testnet only. EUDemo is a test token.'],
      reportSha256: '',
    },
    unread,
  };
  report.watcher.reportSha256 = reportHash({ ...report, generatedAt: undefined, watcher: { ...report.watcher, reportSha256: undefined } });
  return report;
}
void parseAttestMemo;
