/**
 * Secret gate for an export directory: checks, in memory, that none of gowe's secrets occur in any file. Prints only counts and file names, never values.
 *   pnpm tsx scripts/secret-scan.ts <dir>
 * Checked: every value of the gowe env file (length >= 8), the signing keys of credentials 0..30 derived from the seed, the agent hybrid secret keys,
 * the first six words of the seed phrase, and token/mnemonic patterns (GitHub, Vercel, Render prefixes, 24-word runs).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { readGoweEnvAll, credSigningKeyHex, seedIdentitySecrets, REPO_ROOT } from '@qhands/chain';

const dir = process.argv[2]; if (!dir) { console.error('usage: secret-scan.ts <dir>'); process.exit(2); }
const secrets: { name: string; v: string }[] = [];
const env = readGoweEnvAll();
for (const [k, v] of Object.entries(env)) if (v && v.length >= 8) secrets.push({ name: 'env:' + k, v });
for (let c = 0; c <= 30; c++) secrets.push({ name: 'derivedkey:' + c, v: credSigningKeyHex(c) });
// Machines without the local key files (a fresh clone) still scan everything else; the skipped groups are named in the output.
const skipped: string[] = [];
try { const ak = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-keys.private.json'), 'utf8')); secrets.push({ name: 'agent-ed-sk', v: ak.ed.sk }, { name: 'agent-pq-sk', v: ak.pq.sk }); } catch { skipped.push('agent hybrid keys (no local key file)'); }
try { const id = seedIdentitySecrets(); secrets.push({ name: 'identity-idCredSec', v: id.idCredSec }, { name: 'identity-prfKey', v: id.prfKey }, { name: 'identity-sigBlinding', v: id.sigBlinding });
  for (const n of [20, 21, 37, 180]) for (const [a, v] of Object.entries(id.attributeRandomness(n))) secrets.push({ name: `identity-attr-${n}-${a}`, v }); } catch { skipped.push('identity secrets (no local identity object)'); }
// extra private key files kept outside the repo (e.g. rotated worker-agent keys): QHANDS_SCAN_KEY_FILES=path1:path2
for (const f of (process.env.QHANDS_SCAN_KEY_FILES ?? '').split(':').filter(Boolean)) { try { const k = JSON.parse(readFileSync(f, 'utf8')); secrets.push({ name: 'keyfile-ed-sk', v: k.ed.sk }, { name: 'keyfile-pq-sk', v: k.pq.sk }); } catch { skipped.push('key file ' + f.split('/').pop()); } }
const atk = resolve(REPO_ROOT, 'data/gowe/attack-escrow.private.json'); try { const a = JSON.parse(readFileSync(atk, 'utf8')); for (const [r, k] of Object.entries<any>(a.keys ?? {})) secrets.push({ name: 'attack-escrow-' + r, v: k.signingKey }); } catch { /* optional */ }
if (env.seed) secrets.push({ name: 'seed-first-6-words', v: env.seed.split(/\s+/).slice(0, 6).join(' ') });
const files: string[] = []; (function walk(d: string) { for (const e of readdirSync(d)) { if (e === '.git' || e === 'node_modules') continue; const p = resolve(d, e); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(resolve(dir));
const pats = [/ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /\bvcp_[A-Za-z0-9]{20,}/, /\brnd_[A-Za-z0-9]{20,}/, /(?:[a-z]{3,8} ){23}[a-z]{3,8}\b/];
const hits: string[] = [];
for (const f of files) {
  const s = readFileSync(f).toString('latin1');
  for (const sec of secrets) if (s.includes(sec.v)) hits.push(`${sec.name} in ${f.slice(resolve(dir).length)}`);
  for (const p of pats) if (p.test(s)) hits.push(`pattern ${p} in ${f.slice(resolve(dir).length)}`);
}
console.log(`files scanned ${files.length}, secret values checked ${secrets.length}, HITS ${hits.length}`); if (skipped.length) console.log('  skipped: ' + skipped.join('; ')); for (const h of hits) console.log('  ' + h);
process.exit(hits.length ? 1 : 0);
