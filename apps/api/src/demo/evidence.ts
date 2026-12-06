import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXPLORER_TX } from '@qhands/chain';

export interface EvidenceTx { label: string; hash: string; explorer: string }
export interface EvidenceProbe { id: string; title: string; claim: string; status: string; checks: { pass: number; total: number }; txs: EvidenceTx[] }
export interface EvidenceSummary {
  file: string | null; startedAt?: string; finishedAt?: string; network?: string; sponsorCcdSpent?: string; probes: EvidenceProbe[]; txCount: number;
  aborted: string[]; others: string[];
}

/** Recorded evidence says "gowe" in older titles; the product speaks of team test accounts. */
const neutral = (x: unknown): string => String(x ?? '').replace(/\bgowe\b/gi, 'team');

/** Reads the newest evidence/m1-run-*.json. Read only; nothing is cached across file changes. */
export class EvidenceStore {
  constructor(private dir: string, private readmePath?: string) {}
  private newest(): { file: string; json: any } | null {
    if (!existsSync(this.dir)) return null;
    const files = readdirSync(this.dir).filter(f => /^m1-run-.*\.json$/.test(f)).sort();
    const file = files[files.length - 1];
    if (!file) return null;
    try { return { file, json: JSON.parse(readFileSync(resolve(this.dir, file), 'utf8')) }; } catch { return null; }
  }
  summary(): EvidenceSummary {
    const n = this.newest();
    const all = existsSync(this.dir) ? readdirSync(this.dir).filter(f => f.endsWith('.json')) : [];
    if (!n) return { file: null, probes: [], txCount: 0, aborted: all.filter(f => f.startsWith('aborted')), others: [] };
    // probes were run in separate m1-run files: merge them, the newest file wins per probe id
    const byId = new Map<string, any>();
    for (const f of readdirSync(this.dir).filter(x => /^m1-run-.*\.json$/.test(x)).sort()) {
      try { for (const p of JSON.parse(readFileSync(resolve(this.dir, f), 'utf8')).probes ?? []) byId.set(p.id, p); } catch { /* skip an unreadable file */ }
    }
    const probes: EvidenceProbe[] = [...byId.values()].map((p: any) => {
      const checks = (p.detail?.checks ?? []) as { pass: boolean }[];
      return { id: p.id, title: neutral(p.title), claim: neutral(p.claim), status: p.status, checks: { pass: checks.filter(c => c.pass).length, total: checks.length }, txs: (p.txs ?? []).map((t: any) => ({ label: t.label, hash: t.hash, explorer: EXPLORER_TX(t.hash) })) };
    });
    return {
      file: n.file, startedAt: n.json.startedAt, finishedAt: n.json.finishedAt, network: n.json.network,
      sponsorCcdSpent: n.json.meta?.sponsorCcdSpentMicro ? (Number(n.json.meta.sponsorCcdSpentMicro) / 1e6).toFixed(2) : undefined,
      probes, txCount: probes.reduce((a, p) => a + p.txs.length, 0),
      aborted: all.filter(f => f.startsWith('aborted')), others: all.filter(f => f !== n.file && !f.startsWith('aborted')),
    };
  }
  forProbe(id?: string): { file: string | null; probe?: string; status?: string; checks?: string; txs: EvidenceTx[] } {
    const s = this.summary();
    const p = id ? s.probes.find(x => x.id === id) : undefined;
    return { file: s.file, probe: p?.id, status: p?.status, checks: p ? `${p.checks.pass}/${p.checks.total}` : undefined, txs: p?.txs ?? [] };
  }
  /** Custody v3 probes (evidence/custody-v3-<time>.json, newest file): a recorded transaction links the hashes the probe stored. */
  forCustodyV3(id?: string): { file: string | null; probe?: string; status?: string; checks?: string; txs: EvidenceTx[] } {
    if (!existsSync(this.dir)) return { file: null, txs: [] };
    const file = readdirSync(this.dir).filter(f => /^custody-v3-\d{4}-.*\.json$/.test(f)).sort().pop();
    if (!file) return { file: null, txs: [] };
    try {
      const j = JSON.parse(readFileSync(resolve(this.dir, file), 'utf8'));
      const p = (j.probes ?? []).find((x: any) => x.id === id);
      if (!p) return { file, txs: [] };
      const labels: [string, string][] = [['deployTx', 'escrow deploy'], ['fundTx', 'fund'], ['refundTx', 'pre-signed refund'], ['releaseTx', 'release']];
      const txs: EvidenceTx[] = labels.filter(([k]) => typeof p[k] === 'string' && /^[0-9a-f]{64}$/.test(p[k])).map(([k, label]) => ({ label, hash: p[k], explorer: EXPLORER_TX(p[k]) }));
      return { file, probe: p.id, status: p.pass ? 'pass' : 'fail', checks: p.pass ? '1/1' : '0/1', txs };
    } catch { return { file, txs: [] }; }
  }
  /** The generated README table, so /judges shows exactly what the README says. */
  readmeProven(): string | null {
    if (!this.readmePath || !existsSync(this.readmePath)) return null;
    const s = readFileSync(this.readmePath, 'utf8');
    const a = '<!-- PROVEN:START -->', b = '<!-- PROVEN:END -->';
    return s.includes(a) && s.includes(b) ? s.slice(s.indexOf(a) + a.length, s.indexOf(b)).trim() : null;
  }
}
