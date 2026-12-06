import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';

/**
 * Honesty guard: the phrase "contract decides on chain" overstated what the contract enforces (E4b). It must not come back
 * in the web app or the README. The approved wording is in apps/web/src/lib/copy.ts (ENFORCEMENT).
 * Runs from the apps/web package directory (CI and `pnpm --filter ./apps/web test` both do).
 */
const FORBIDDEN = [/contract decides on chain/i];
const SRC = resolve(process.cwd(), 'src');
const README = resolve(process.cwd(), '../../README.md');

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return filesUnder(p);
    return ['.ts', '.tsx', '.css', '.html', '.md'].includes(extname(p)) ? [p] : [];
  });
}

describe('honest enforcement wording', () => {
  it('the phrase "contract decides on chain" does not appear in apps/web/src', () => {
    const hits = filesUnder(SRC).filter(f => FORBIDDEN.some(re => re.test(readFileSync(f, 'utf8'))));
    expect(hits).toEqual([]);
  });
  it('the phrase "contract decides on chain" does not appear in README.md', () => {
    expect(FORBIDDEN.some(re => re.test(readFileSync(README, 'utf8')))).toBe(false);
  });
  it('the purchase transaction 837c6e49 does not appear in apps/web/src or README.md', () => {
    const hits = filesUnder(SRC).filter(f => /837c6e49/i.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
    expect(/837c6e49/i.test(readFileSync(README, 'utf8'))).toBe(false);
  });
  it('the approved sentence is what the site shows', () => {
    const copy = readFileSync(resolve(SRC, 'lib', 'copy.ts'), 'utf8');
    expect(copy).toContain('The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage.');
  });
  it('the current public agent cards use the approved wording', () => {
    for (const f of ['public/.well-known/agent-card.json', 'public/agents/1716/agent-card-v3.json', 'public/agents/1716/agent-card-v4.json']) {
      const card = readFileSync(resolve(process.cwd(), f), 'utf8');
      expect(FORBIDDEN.some(re => re.test(card))).toBe(false);
      expect(card).toContain('The contract records the decision on chain.');
    }
  });
});

/**
 * Custody v3 honesty guard: E4b (hirer + both worker keys + one verifier) is closed ONLY for custody v3 tasks (no hirer key on the escrow).
 * Any line that says E4b is closed, impossible, cannot be assembled or no longer possible must name v3 in the same line, and no surface may claim it for v1 or v2 tasks.
 */
const DOCS = resolve(process.cwd(), '../../docs');
const surfaces = (): string[] => [...filesUnder(SRC), README, ...['E4b.md', 'KEY_MAP.md', 'CUSTODY_RESEARCH.md', 'CUSTODY_OPTIONS.md'].map(n => join(DOCS, n))];
describe('custody v3 wording: E4b is closed only for v3 tasks', () => {
  const CLAIM = /E4b[^\n]{0,160}(closed|impossible|cannot be assembled|can no longer|no longer possible|not possible)|(closed|impossible|cannot be assembled|no longer possible)[^\n]{0,80}E4b/i;
  it('every line that says E4b is closed names custody v3 (and does not say it for v1 or v2)', () => {
    const bad: string[] = [];
    for (const f of surfaces()) readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (!CLAIM.test(line)) return;
      const negated = /not closed|stays open|still open|remains open|is open|open for|is not closed|never closed|not yet closed|until/i.test(line);
      if (!/v3/i.test(line) && !negated) bad.push(`${f}:${i + 1}`);
      if (/(v1|v2)[^.]{0,40}(is closed|are closed|closed for)/i.test(line) && !negated) bad.push(`${f}:${i + 1} (v1/v2)`);
    });
    expect(bad).toEqual([]);
  });
  it('the v3 sentence names v3 and the remaining collusion; the legacy sentence keeps E4b open for v1/v2 tasks', () => {
    const copy = readFileSync(resolve(SRC, 'lib', 'copy.ts'), 'utf8');
    expect(copy).toMatch(/ENFORCEMENT = '.*custody v3.*worker and both verifier services colluding/);
    expect(copy).toMatch(/ENFORCEMENT_V2 = '.*a hirer, worker and one verifier colluding could move it without the contract/);
    expect(copy).toMatch(/TEAM DEMO/);
  });
  it('E4b.md says closed for custody v3 tasks only, with Protocol-Level Locks as the end state', () => {
    const e = readFileSync(join(DOCS, 'E4b.md'), 'utf8');
    expect(e).toMatch(/custody v3/i); expect(e).toMatch(/Protocol-Level Locks/); expect(e).toMatch(/v1 and v2|custody v1 and v2|v1 or v2/i); expect(e).toMatch(/TEAM DEMO/);
  });
});
