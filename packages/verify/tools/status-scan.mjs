#!/usr/bin/env node
// Scans files before the scheduled claims run pushes them to the `status` branch. Exit 1 (and nothing is pushed) on:
//  - any 64-hex string not listed in the allow-list file (docs/public-hashes.txt: public transaction hashes, card hashes, key hashes)
//  - QHANDS_*= / *_KEY= / *_SECRET= / *_TOKEN= assignments, "Bearer " headers, ghp_ / github_pat_ tokens
//  - a line of exactly 12 or 24 lowercase words (the shape of a recovery phrase)
// Findings are reported by file, line and rule only; the matching text is never printed.
//   node packages/verify/tools/status-scan.mjs --allow docs/public-hashes.txt claims-latest.log claims-latest.json
import { readFileSync, existsSync } from 'node:fs';

export const RULES = [
  ['assignment of a QHANDS_ variable', /\bQHANDS_[A-Z0-9_]*\s*[=:]\s*\S/],
  ['assignment of a *_KEY / *_SECRET / *_TOKEN variable', /\b[A-Z0-9_]*_(KEY|SECRET|TOKEN)\s*=\s*\S/],
  ['bearer credential', /\bBearer\s+\S/],
  ['GitHub classic token', /\bghp_[A-Za-z0-9]{10,}/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{10,}/],
  ['12 or 24 lowercase words on one line', /^\s*(?:[a-z]+\s+){11}[a-z]+\s*$|^\s*(?:[a-z]+\s+){23}[a-z]+\s*$/],
];

export function loadAllow(text) {
  return new Set(text.split(/\r?\n/).map(l => l.replace(/#.*/, '').trim().toLowerCase()).filter(l => /^[0-9a-f]{64}$/.test(l)));
}

/** Pure: findings for one text. */
export function scanText(text, allow, file = 'input') {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(/(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/g)) if (!allow.has(m[0].toLowerCase())) out.push({ file, line: i + 1, rule: '64-hex value not in the public allow-list' });
    for (const [rule, re] of RULES) if (re.test(line)) out.push({ file, line: i + 1, rule });
  });
  return out;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const args = process.argv.slice(2); const addl = args.indexOf('--allow');
  const allowFile = addl >= 0 ? args.splice(addl, 2)[1] : 'docs/public-hashes.txt';
  const allow = existsSync(allowFile) ? loadAllow(readFileSync(allowFile, 'utf8')) : new Set();
  if (!args.length) { console.error('usage: status-scan.mjs [--allow file] <file...>'); process.exit(2); }
  const findings = args.flatMap(f => scanText(readFileSync(f, 'utf8'), allow, f));
  for (const x of findings) console.error(`secret scan: ${x.file}:${x.line}  ${x.rule}`);
  console.log(findings.length ? `secret scan FAILED: ${findings.length} finding(s); nothing will be pushed` : `secret scan clean: ${args.length} file(s), ${allow.size} allow-listed public hashes`);
  process.exit(findings.length ? 1 : 0);
}
