/**
 * Exports every closed day root of a QHands API into evidence/history/day-<date>.json (a full day bundle: signed root, sealed events, previous record, anchor).
 * The API serves these files when its database does not know a day, so an anchored root does not disappear when the free database is reset.
 *   pnpm history:export [API_URL]
 * Nothing here is trusted: `qhands-verify day <date> --file evidence/history/day-<date>.json --chain` re-checks everything.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, safeErr } from '@qhands/chain';
import { verifyDay } from '@qhands/receipt';

const api = (process.argv[2] ?? process.env.QHANDS_API_URL ?? 'https://qhands-api.onrender.com').replace(/\/$/, '');
try {
  const idx = await (await fetch(`${api}/history`)).json() as { roots: { date: string; anchorTx: string | null }[] };
  const dir = resolve(REPO_ROOT, 'evidence/history'); mkdirSync(dir, { recursive: true }); let n = 0;
  for (const r of idx.roots) {
    if (!r.anchorTx) { console.log(`skip ${r.date}: not anchored yet`); continue; }
    const b = await (await fetch(`${api}/history/${r.date}`)).json() as { source?: string; signed: never; seals: never[] };
    if (b.source === 'repository-archive') { console.log(`skip ${r.date}: already served from the archive`); continue; }
    const v = verifyDay(b as never); if (!v.ok) throw new Error(`${r.date} does not verify offline: ${v.checks.filter(c => !c.ok).map(c => c.name).join('; ')}`);
    const { source: _s, ...clean } = b as Record<string, unknown>; writeFileSync(resolve(dir, `day-${r.date}.json`), JSON.stringify(clean, null, 1) + '\n'); n++; console.log('wrote', r.date);
  }
  console.log(`${n} day bundle(s) written to ${dir}`);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
