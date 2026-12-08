/**
 * `qhands-verify reconcile`: reads the public /audit ledger and /tasks, then re-derives every hosted task's money movements from the chain:
 * fund amount and sender, release recipient and memo, refund recipient and memo, and the escrow key structure. Prints every mismatch.
 */
import { CUSTODY_DESIGNS } from './chain-read.js';
import { isNetworkError, type ChainReader } from './chain.js';
import type { Http } from './claims.js';

export interface Mismatch { task: string; what: string; detail: string }
export interface ReconcileResult { tasks: number; checked: number; mismatches: Mismatch[]; unread: { task: string; what: string }[] }

export async function reconcile(api: string, chain: ChainReader, http: Http, o: { concurrency?: number } = {}): Promise<ReconcileResult> {
  const a = await http(`${api}/audit`); if (a.status !== 200 || !Array.isArray(a.json?.rows)) throw new Error(`/audit answered ${a.status}`);
  const t = await http(`${api}/tasks?limit=200`); if (t.status !== 200 || !Array.isArray(t.json?.tasks)) throw new Error(`/tasks answered ${t.status}`);
  const byId = new Map<string, any>(t.json.tasks.map((x: any) => [x.id, x]));
  const rows: any[] = a.json.rows; const mismatches: Mismatch[] = []; const unread: ReconcileResult['unread'] = []; let checked = 0;
  const bad = (task: string, what: string, detail: string) => mismatches.push({ task, what, detail });
  const read = async <T>(task: string, what: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try { return await fn(); } catch (e) { if (isNetworkError(e)) { unread.push({ task, what }); return undefined; } throw e; }
  };
  for (const r of rows) if (!byId.has(r.task)) bad(r.task, 'audit row without a task', 'the ledger names a task /tasks does not list');
  const one = async (r: any) => {
    const task = byId.get(r.task); const escrow: string = r.escrow; const v = Number(r.custodyVersion ?? 1) as 1 | 2 | 3;
    let funder: string | undefined;
    if (r.fundTx) {
      const f = await read(r.task, 'fund tx', () => chain.tx(r.fundTx));
      if (f) {
        const into = f.transfers.filter(x => x.to === escrow);
        if (!f.found || !f.ok) bad(r.task, 'fund tx', 'not a successful transaction on chain');
        else if (into.length !== 1) bad(r.task, 'fund tx', `${into.length} transfers into the escrow`);
        else {
          funder = into[0]!.from;
          if (into[0]!.amountMicro !== String(r.fundedMicro)) bad(r.task, 'fund amount', `chain ${into[0]!.amountMicro}, ledger ${r.fundedMicro}`);
          if (into[0]!.amountMicro !== String(r.wageMicro)) bad(r.task, 'fund amount vs wage', `chain ${into[0]!.amountMicro}, wage ${r.wageMicro}`);
          if (task?.agentAccount && funder !== task.agentAccount) bad(r.task, 'fund sender', `chain ${funder.slice(0, 8)}…, task agent account ${String(task.agentAccount).slice(0, 8)}…`);
        }
      }
    } else if (BigInt(r.fundedMicro ?? 0) > 0n) bad(r.task, 'fund tx', 'ledger says funded but names no fund tx');
    if (r.releaseTx) {
      const x = await read(r.task, 'release tx', () => chain.tx(r.releaseTx));
      if (x) {
        const tr = x.transfers[0];
        if (!x.found || !x.ok || x.transfers.length !== 1 || !tr) bad(r.task, 'release tx', 'not one successful transfer on chain');
        else {
          if (tr.from !== escrow) bad(r.task, 'release sender', 'the wage did not leave the task escrow');
          if (task?.worker && tr.to !== task.worker) bad(r.task, 'release recipient', `chain ${tr.to.slice(0, 8)}…, task worker ${String(task.worker).slice(0, 8)}…`);
          if (r.attestTx && tr.memo !== `HND1A:${r.attestTx}`) bad(r.task, 'release memo', `chain "${String(tr.memo).slice(0, 16)}", expected HND1A:<attest tx>`);
          if (tr.amountMicro !== String(r.wageMicro)) bad(r.task, 'release amount', `chain ${tr.amountMicro}, wage ${r.wageMicro}`);
        }
      }
    }
    if (r.refundTx) {
      const x = await read(r.task, 'refund tx', () => chain.tx(r.refundTx));
      if (x) {
        const tr = x.transfers[0];
        if (!x.found || !x.ok || x.transfers.length !== 1 || !tr) bad(r.task, 'refund tx', 'not one successful transfer on chain');
        else {
          if (tr.from !== escrow) bad(r.task, 'refund sender', 'the wage did not leave the task escrow');
          if (funder && tr.to !== funder) bad(r.task, 'refund recipient', `chain ${tr.to.slice(0, 8)}…, funder ${funder.slice(0, 8)}…`);
          const want = v === 3 ? `QHR3:${r.task}` : `HND1A:${r.attestTx}`;
          if (tr.memo !== want) bad(r.task, 'refund memo', `chain "${String(tr.memo).slice(0, 20)}", expected ${v === 3 ? 'QHR3:<task>' : 'HND1A:<attest tx>'}`);
        }
      }
    }
    if (escrow && r.fundTx) {
      const k = await read(r.task, 'escrow keys', () => chain.keys(escrow));
      if (k) { const d = CUSTODY_DESIGNS[v]; if ((k.accountThreshold ?? 1) !== 1 || k.credentialThreshold !== d.threshold || k.keyIndexes.length !== d.keys) bad(r.task, 'escrow key structure', `chain threshold ${k.credentialThreshold}, ${k.keyIndexes.length} keys; custody v${v} needs ${d.threshold} of ${d.keys}`); }
    }
    checked++;
  };
  let next = 0; const worker = async () => { while (next < rows.length) { const r = rows[next++]; if (byId.has(r.task)) await one(r); } };
  await Promise.all(Array.from({ length: o.concurrency ?? 6 }, worker));
  return { tasks: rows.length, checked, mismatches, unread };
}
