/**
 * Fact ledger: every place a document or page states a public fact, as a list of named checks. Each check names a source (a repository
 * file, or with --prod a live page bundle or API answer), an anchored regular expression with exactly one capture group, and the
 * docs/FACTS.json key the captured value must equal.
 *
 *   pnpm facts            # repository files
 *   pnpm facts:prod       # also the live site bundle (/, /attack, /judges, /audit pages) and the /audit API
 *   ... --json            # machine-readable output
 *
 * PASS: the value equals FACTS. FAIL: it differs (or the anchor is ambiguous). UNKNOWN: the anchor was not found or the source could not
 * be read; it is reported but is not a failure. Before matching, dates, pixel sizes, durations and hex hashes are masked out of the text,
 * so a check can never capture one by accident (checks of kind "date" read the raw text).
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Kind = 'number' | 'text' | 'date' | 'min';
export interface FactCheck {
  id: string;
  /** repository path (a "*" in the file name picks the newest match), or "prod:web" (live site bundle), or "prod:api:<path>" (JSON) */
  source: string;
  /** one capture group; for prod:api sources use `json` instead */
  anchor?: RegExp;
  json?: string;
  fact: string;
  kind?: Kind;
  /** every match must equal the fact (at least one); default: the anchor must match exactly once */
  all?: boolean;
  /** captured phrase -> fact value */
  map?: Record<string, unknown>;
}
export type Verdict = 'PASS' | 'FAIL' | 'UNKNOWN';
export interface Result { id: string; source: string; fact: string; expected: unknown; found: unknown; verdict: Verdict; detail: string }

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';

/** Markdown emphasis and code marks removed, so anchors read the words a person reads. */
export const plain = (t: string) => t.replace(/\*\*|`/g, '');
/** Dates, pixel sizes, durations and hex hashes replaced by placeholders: a number check can never capture one. */
export function maskNoise(t: string): string {
  return plain(t)
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?/g, '‹date›')
    .replace(new RegExp(`\\b\\d{1,2}(?:\\s*[–-]\\s*\\d{1,2})?\\s+(?:${MONTHS})(?:\\s+\\d{4})?\\b`, 'g'), '‹date›')
    .replace(new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2}(?:,?\\s+\\d{4})?\\b`, 'g'), '‹date›')
    .replace(/\b\d+(?:\.\d+)?\s?px\b/g, '‹px›')
    .replace(/\b\d+(?:[._]\d+)?\s?(?:ms|milliseconds?|s|secs?|seconds?|min|minutes?|h|hours?)\b/g, '‹duration›')
    .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/g, '‹hash›');
}
export function normalize(raw: string, kind: Kind, map?: Record<string, unknown>): unknown {
  const v = raw.trim();
  if (map) return v in map ? map[v] : `unmapped:${v}`;
  if (kind === 'number' || kind === 'min') { const w = WORDS[v.toLowerCase()]; return w ?? (/^\d+$/.test(v) ? Number(v) : v); }
  return v;
}
const getPath = (o: any, path: string) => path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);

/** Pure: one check against one source text (or parsed JSON). */
export function evaluate(c: FactCheck, src: string | object | null, facts: object): Result {
  const expected = getPath(facts, c.fact); const kind = c.kind ?? 'number';
  const base = { id: c.id, source: c.source, fact: c.fact, expected };
  if (expected === undefined) return { ...base, found: null, verdict: 'FAIL', detail: `FACTS has no key ${c.fact}` };
  if (src == null) return { ...base, found: null, verdict: 'UNKNOWN', detail: 'source not readable' };
  const eq = (v: unknown) => kind === 'min' ? BigInt(String(v)) >= BigInt(String(expected)) : String(v) === String(expected);
  if (c.json) {
    const v = getPath(src, c.json); if (v === undefined) return { ...base, found: null, verdict: 'UNKNOWN', detail: `no ${c.json} in the answer` };
    return { ...base, found: v, verdict: eq(v) ? 'PASS' : 'FAIL', detail: kind === 'min' ? `${c.json} must be at least the fact` : c.json };
  }
  if (!c.anchor) return { ...base, found: null, verdict: 'FAIL', detail: 'check has neither anchor nor json' };
  const text = kind === 'date' ? plain(String(src)) : maskNoise(String(src));
  const re = new RegExp(c.anchor.source, c.anchor.flags.includes('g') ? c.anchor.flags : c.anchor.flags + 'g');
  const found = [...text.matchAll(re)].map(m => normalize(m[1] ?? '', kind, c.map));
  if (!found.length) return { ...base, found: null, verdict: 'UNKNOWN', detail: 'anchor not found' };
  if (!c.all && found.length > 1) return { ...base, found, verdict: 'FAIL', detail: `the anchor matches ${found.length} places; it must match exactly one` };
  const bad = found.filter(v => !eq(v));
  return { ...base, found: c.all ? found : found[0], verdict: bad.length ? 'FAIL' : 'PASS', detail: c.all ? `${found.length} place(s)` : 'one place' };
}

const W = '(\\w+)';
/** The ledger. Ids are stable; add a check when a new place states a fact. */
export const CHECKS: FactCheck[] = [
  // README: diagram and its note
  { id: 'readme.diagram.v3.keys', source: 'README.md', anchor: new RegExp(`wage locked \\(${W} keys, all \\w+ needed\\)`), fact: 'custody.v3.keys' },
  { id: 'readme.diagram.v3.threshold', source: 'README.md', anchor: new RegExp(`wage locked \\(\\w+ keys, all ${W} needed\\)`), fact: 'custody.v3.threshold' },
  { id: 'readme.diagram-note.v3.keys', source: 'README.md', anchor: new RegExp(`show custody v3, used by every new task: ${W} keys`), fact: 'custody.v3.keys' },
  { id: 'readme.diagram-note.v2.keys', source: 'README.md', anchor: new RegExp(`used custody v2 \\(${W} keys, threshold \\w+\\)`), fact: 'custody.v2.keys' },
  { id: 'readme.diagram-note.v2.threshold', source: 'README.md', anchor: new RegExp(`used custody v2 \\(\\w+ keys, threshold ${W}\\)`), fact: 'custody.v2.threshold' },
  // README: security model
  { id: 'readme.security.v3.keys', source: 'README.md', anchor: new RegExp(`New tasks use custody v3: the escrow account has ${W} keys`), fact: 'custody.v3.keys' },
  { id: 'readme.security.v3.threshold', source: 'README.md', anchor: new RegExp(`\\(key indexes 0 to 3\\) and credential threshold ${W} of \\w+`), fact: 'custody.v3.threshold' },
  { id: 'readme.security.v3.hirer-key', source: 'README.md', anchor: /credential threshold \w+ of \w+, and (the hirer has no key) on it/, fact: 'custody.v3.hirerKey', kind: 'text', map: { 'the hirer has no key': false } },
  { id: 'readme.security.v2.keys', source: 'README.md', anchor: new RegExp(`Tasks created before v3 use custody v2: the escrow account has ${W} keys`), fact: 'custody.v2.keys' },
  { id: 'readme.security.v2.threshold', source: 'README.md', anchor: new RegExp(`\\{agent, worker, verifierA, verifierB, workerB\\} and credential threshold ${W}\\. The team holds`), fact: 'custody.v2.threshold' },
  { id: 'readme.security.v1.keys', source: 'README.md', anchor: new RegExp(`The earlier \\(v1\\) escrow account has ${W} keys`), fact: 'custody.v1.keys' },
  { id: 'readme.security.v1.threshold', source: 'README.md', anchor: new RegExp(`\\{agent, worker, verifierA, verifierB\\} and credential threshold ${W}, so the chain`), fact: 'custody.v1.threshold' },
  { id: 'readme.section9.v2.keys', source: 'README.md', anchor: new RegExp(`escrow the wage in a ${W}-key account that needs \\w+ signatures`), fact: 'custody.v2.keys' },
  { id: 'readme.section9.v2.threshold', source: 'README.md', anchor: new RegExp(`escrow the wage in a \\w+-key account that needs ${W} signatures`), fact: 'custody.v2.threshold' },
  { id: 'readme.mcp.hire-human.v3.keys', source: 'README.md', anchor: new RegExp(`locked on chain in a ${W}-key escrow that needs all \\w+ signatures \\(custody v3`), fact: 'custody.v3.keys' },
  { id: 'readme.new-tasks.version', source: 'README.md', anchor: /New tasks use custody v(\d)/, fact: 'custody.newTasks', all: true },
  { id: 'readme.location.wording', source: 'README.md', anchor: /(The exact place is not on chain; the public pages show it only rounded to about 1 km after the task ended\.)/, fact: 'location.wording', kind: 'text', all: true },
  // JUDGES.md
  { id: 'judges.checked-on', source: 'JUDGES.md', anchor: new RegExp(`Checked against the live API and the public evidence on (\\d{1,2} (?:${MONTHS}) \\d{4})`), fact: 'checkedOn', kind: 'date' },
  { id: 'judges.cost.per-hire', source: 'JUDGES.md', anchor: /One hosted testnet hire \(custody v3, [^)]*\) cost ([\d.]+) CCD in fees/, fact: 'fees.perHireCcd', kind: 'text' },
  { id: 'judges.cost.sponsor', source: 'JUDGES.md', anchor: /: ([\d.]+) CCD paid by the sponsor and [\d.]+ CCD by the policy verifier/, fact: 'fees.sponsorCcd', kind: 'text' },
  { id: 'judges.cost.verifier', source: 'JUDGES.md', anchor: /CCD paid by the sponsor and ([\d.]+) CCD by the policy verifier/, fact: 'fees.verifierCcd', kind: 'text' },
  // docs/PATH_TO_PRODUCTION.md
  { id: 'ptp.fees.total', source: 'docs/PATH_TO_PRODUCTION.md', anchor: /\| Total \| \d+ transactions \| ([\d.]+) \|/, fact: 'fees.perHireCcd', kind: 'text' },
  { id: 'ptp.mainnet.registry', source: 'docs/PATH_TO_PRODUCTION.md', anchor: /\| Agent registry \(CIS-8004\) \| <12802,0> \| (<\d+,\d+>)\./, fact: 'registry.mainnet', kind: 'text' },
  { id: 'ptp.mainnet.cis8', source: 'docs/PATH_TO_PRODUCTION.md', anchor: /\| CIS-8 key binding \| <12801,0> \| (<\d+,\d+>) \|/, fact: 'cis8.mainnet', kind: 'text' },
  { id: 'ptp.registry.mainnet-index', source: 'docs/PATH_TO_PRODUCTION.md', anchor: /mainnet CIS-8004 registry, index (<\d+,\d+>)/, fact: 'registry.mainnet', kind: 'text' },
  // the newest committed check:live run log
  { id: 'evidence.check-live.claims', source: 'evidence/check-live-*.log', anchor: /^check:live\s+(\d+) claims:/m, fact: 'checkLive.claims', all: true },
  // web source
  { id: 'web.judges.v3.keys', source: 'apps/web/src/pages/Judges.tsx', anchor: /custody v3 for new tasks: (\d+) keys, threshold \d+/, fact: 'custody.v3.keys' },
  { id: 'web.judges.v3.threshold', source: 'apps/web/src/pages/Judges.tsx', anchor: /custody v3 for new tasks: \d+ keys, threshold (\d+)/, fact: 'custody.v3.threshold' },
  { id: 'web.judges.v2.keys', source: 'apps/web/src/pages/Judges.tsx', anchor: /custody v2: (\d+) keys, threshold \d+; v1/, fact: 'custody.v2.keys' },
  { id: 'web.judges.v1.threshold', source: 'apps/web/src/pages/Judges.tsx', anchor: /; v1: \d+ keys, threshold (\d+)\)/, fact: 'custody.v1.threshold' },
  { id: 'web.attack.v3.keys', source: 'apps/web/src/pages/Attack.tsx', anchor: /custody v3 · (\d+) keys, all needed/, fact: 'custody.v3.keys' },
  { id: 'web.attack.v2.keys', source: 'apps/web/src/pages/Attack.tsx', anchor: /custody v2 · (\d+) keys, threshold \d+/, fact: 'custody.v2.keys' },
  { id: 'web.attack.v2.threshold', source: 'apps/web/src/pages/Attack.tsx', anchor: /custody v2 · \d+ keys, threshold (\d+)/, fact: 'custody.v2.threshold' },
  { id: 'web.attack.v1.threshold', source: 'apps/web/src/pages/Attack.tsx', anchor: /custody v1 · \d+ keys, threshold (\d+)/, fact: 'custody.v1.threshold' },
  { id: 'web.copy.new-tasks.version', source: 'apps/web/src/lib/copy.ts', anchor: /security sentence for NEW tasks \(custody v(\d)\)/, fact: 'custody.newTasks', all: true },
  // --prod: the deployed site bundle and the live API
  { id: 'prod.web.attack.v3.keys', source: 'prod:web', anchor: /custody v3 · (\d+) keys, all needed/, fact: 'custody.v3.keys' },
  { id: 'prod.web.attack.v2.threshold', source: 'prod:web', anchor: /custody v2 · \d+ keys, threshold (\d+)/, fact: 'custody.v2.threshold' },
  { id: 'prod.web.judges.v3.keys', source: 'prod:web', anchor: /custody v3 for new tasks: (\d+) keys, threshold \d+/, fact: 'custody.v3.keys' },
  { id: 'prod.web.new-tasks.version', source: 'prod:web', anchor: /custody v(\d) for new tasks/, fact: 'custody.newTasks', all: true },
  { id: 'prod.audit.refunded', source: 'prod:api:/audit', json: 'totals.refundedMicro', fact: 'eudemo.refundedMicro', kind: 'text' },
  { id: 'prod.audit.released', source: 'prod:api:/audit', json: 'totals.releasedMicro', fact: 'eudemo.releasedMicroAtLeast', kind: 'min' },
];

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** A repository path; a "*" in the file name picks the newest (last in sort order) match. */
export function readRepoFile(root: string, rel: string): string | null {
  if (rel.includes('*')) {
    const dir = resolve(root, dirname(rel)); if (!existsSync(dir)) return null;
    const re = new RegExp('^' + basename(rel).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    const f = readdirSync(dir).filter(x => re.test(x)).sort().pop(); return f ? readFileSync(resolve(dir, f), 'utf8') : null;
  }
  const p = resolve(root, rel); return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

export interface LedgerOpts { root?: string; facts?: object; prod?: boolean; web?: string; api?: string; fetch?: typeof fetch; checks?: FactCheck[] }
/** The live site bundle: the HTML of /, /attack, /judges and /audit plus every script they load. */
export async function prodWebText(web: string, f: typeof fetch): Promise<string | null> {
  try {
    const pages: string[] = []; const scripts = new Set<string>();
    for (const p of ['/', '/attack', '/judges', '/audit']) {
      const r = await f(web + p, { signal: AbortSignal.timeout(30_000) }); if (!r.ok) continue; const html = await r.text(); pages.push(html);
      for (const m of html.matchAll(/<script[^>]+src="([^"]+\.js)"/g)) scripts.add(new URL(m[1]!, web).href);
    }
    for (const s of scripts) { const r = await f(s, { signal: AbortSignal.timeout(30_000) }); if (r.ok) pages.push(await r.text()); }
    return pages.length ? pages.join('\n') : null;
  } catch { return null; }
}
export async function runLedger(o: LedgerOpts = {}): Promise<Result[]> {
  const root = o.root ?? ROOT; const facts = o.facts ?? JSON.parse(readFileSync(resolve(root, 'docs/FACTS.json'), 'utf8'));
  const f = o.fetch ?? fetch; const web = o.web ?? 'https://qhands.vercel.app'; const api = o.api ?? 'https://qhands-api.onrender.com';
  const cache = new Map<string, Promise<string | object | null>>();
  const load = (src: string): Promise<string | object | null> => {
    if (!cache.has(src)) cache.set(src, (async () => {
      if (src === 'prod:web') return prodWebText(web, f);
      if (src.startsWith('prod:api:')) { try { const r = await f(api + src.slice(9), { signal: AbortSignal.timeout(90_000) }); return r.ok ? await r.json() as object : null; } catch { return null; } }
      return readRepoFile(root, src);
    })());
    return cache.get(src)!;
  };
  const out: Result[] = [];
  for (const c of (o.checks ?? CHECKS).filter(c => o.prod || !c.source.startsWith('prod:'))) out.push(evaluate(c, await load(c.source), facts));
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2); const flag = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const rows = await runLedger({ prod: a.includes('--prod'), web: flag('--web'), api: flag('--api') });
  const n = (v: Verdict) => rows.filter(r => r.verdict === v).length;
  if (a.includes('--json')) console.log(JSON.stringify({ checks: rows.length, pass: n('PASS'), fail: n('FAIL'), unknown: n('UNKNOWN'), rows }, null, 2));
  else {
    for (const r of rows) console.log(`${r.verdict.padEnd(7)} ${r.id}  ${r.source}  ${r.fact} = ${JSON.stringify(r.expected)}${r.verdict === 'PASS' ? '' : `  found ${JSON.stringify(r.found)} (${r.detail})`}`);
    console.log(`\nfact ledger: ${n('PASS')} PASS, ${n('FAIL')} FAIL, ${n('UNKNOWN')} UNKNOWN (${rows.length} named checks)`);
  }
  process.exit(n('FAIL') ? 1 : 0);
}
