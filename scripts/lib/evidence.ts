import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { safeErr, EXPLORER_TX, summarizeTx, type TxResult } from '@qhands/chain';

export interface EvTx { label: string; hash: string; explorer: string; ok: boolean; type: string; rejectReason: string | null; sponsorCostMicro: string; ms: number }
export interface EvProbe {
  id: string; title: string; claim: string;
  status: 'pass' | 'fail' | 'error' | 'skipped';
  detail: Record<string, unknown>;
  txs: EvTx[];
  ms: number;
  failure?: string;
}

export const toEvTx = (label: string, r: TxResult): EvTx => ({ label, hash: r.hash, explorer: EXPLORER_TX(r.hash), ok: r.ok, type: r.type, rejectReason: r.rejectReason, sponsorCostMicro: r.sponsorCostMicro, ms: r.ms });

export class Evidence {
  probes: EvProbe[] = [];
  startedAt = new Date().toISOString();
  meta: Record<string, unknown> = {};
  constructor(private dir: string) { mkdirSync(dir, { recursive: true }); }

  /** Runs one probe. A throw becomes status 'error' and the run continues. */
  async probe(id: string, title: string, claim: string, fn: (p: { tx: (label: string, r: TxResult) => void; hash: (label: string, hash: string) => Promise<void>; detail: Record<string, unknown>; check: (name: string, cond: boolean, info?: unknown) => void }) => Promise<void>): Promise<EvProbe> {
    const t0 = Date.now();
    const rec: EvProbe = { id, title, claim, status: 'pass', detail: {}, txs: [], ms: 0 };
    const checks: { name: string; pass: boolean; info?: unknown }[] = [];
    const ctx = {
      tx: (label: string, r: TxResult) => { rec.txs.push(toEvTx(label, r)); },
      hash: async (label: string, hash: string) => { rec.txs.push(toEvTx(label, await summarizeTx(hash))); },
      detail: rec.detail,
      check: (name: string, cond: boolean, info?: unknown) => { checks.push({ name, pass: !!cond, info }); },
    };
    try { await fn(ctx); } catch (e) { rec.status = 'error'; rec.failure = safeErr(e); }
    rec.detail.checks = checks;
    if (rec.status !== 'error' && checks.some(c => !c.pass)) { rec.status = 'fail'; rec.failure = 'failed checks: ' + checks.filter(c => !c.pass).map(c => c.name).join('; '); }
    rec.ms = Date.now() - t0;
    this.probes.push(rec);
    console.log(`[${rec.status.toUpperCase()}] ${id} ${title} (${rec.ms} ms)${rec.failure ? ' :: ' + rec.failure : ''}`);
    this.flush();
    return rec;
  }

  private path = '';
  flush(finalPath?: string) {
    const stamp = this.startedAt.replace(/[:.]/g, '-');
    this.path = finalPath ?? this.path ?? '';
    if (!this.path) this.path = resolve(this.dir, `m1-run-${stamp}.json`);
    const allTx = this.probes.flatMap(p => p.txs);
    const totalSponsor = allTx.reduce((a, t) => a + BigInt(t.sponsorCostMicro || '0'), 0n);
    writeFileSync(this.path, JSON.stringify({
      schema: 'hands-m1-evidence/1', network: 'concordium-testnet', startedAt: this.startedAt, finishedAt: new Date().toISOString(),
      meta: this.meta,
      summary: { probes: this.probes.length, pass: this.probes.filter(p => p.status === 'pass').length, fail: this.probes.filter(p => p.status === 'fail').length, error: this.probes.filter(p => p.status === 'error').length, txCount: allTx.length, sponsorCostMicroCcd: totalSponsor.toString() },
      probes: this.probes,
    }, null, 1));
  }
  get file() { return this.path; }
}
