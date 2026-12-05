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
    for (const f of ['public/.well-known/agent-card.json', 'public/agents/1716/agent-card-v3.json']) {
      const card = readFileSync(resolve(process.cwd(), f), 'utf8');
      expect(FORBIDDEN.some(re => re.test(card))).toBe(false);
      expect(card).toContain('The contract records the decision on chain.');
    }
  });
});
