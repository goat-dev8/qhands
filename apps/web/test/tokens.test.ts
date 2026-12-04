import { describe, it, expect } from 'vitest';
import { COLORS, PAIRS, contrast } from '../src/lib/tokens';
import { readFileSync } from 'node:fs';

describe('contrast tokens (WCAG AA)', () => {
  for (const [fg, bg, min, where] of PAIRS) {
    it(`${fg} on ${bg} >= ${min}:1 (${where})`, () => { expect(contrast(COLORS[fg], COLORS[bg])).toBeGreaterThanOrEqual(min); });
  }
  it('the CSS theme uses the same hex values as the tokens', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    for (const v of [COLORS.paper, COLORS.ink, COLORS.line, COLORS.orange, COLORS.green, COLORS.danger]) expect(css.toUpperCase()).toContain(v.toUpperCase());
  });
  it('the spec colours are exactly the ones asked for', () => { expect(COLORS).toMatchObject({ paper: '#F7F5F0', ink: '#101828', line: '#E4E1D8', orange: '#FF5A1F', green: '#12B76A', danger: '#D92D20' }); });
});
