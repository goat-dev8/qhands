import { describe, it, expect } from 'vitest';
import { COLORS, PAIRS, contrast } from '../src/lib/tokens';
import { readFileSync } from 'node:fs';

describe('contrast tokens (WCAG AA)', () => {
  for (const [fg, bg, min, where] of PAIRS) {
    it(`${fg} on ${bg} >= ${min}:1 (${where})`, () => { expect(contrast(COLORS[fg], COLORS[bg])).toBeGreaterThanOrEqual(min); });
  }
  it('the CSS theme uses the same hex values as the tokens', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    for (const v of [COLORS.paper, COLORS.card, COLORS.ink, COLORS.muted, COLORS.line, COLORS.lime, COLORS.green, COLORS.danger]) expect(css.toUpperCase()).toContain(v.toUpperCase());
  });
  it('the dark system colours are exactly the chosen ones (warm night, cream, lime accent; no orange)', () => {
    expect(COLORS).toMatchObject({ paper: '#14120E', card: '#1C1A15', ink: '#EDE6D6', line: '#3A352C', lime: '#D7F25A', green: '#6BD49A', danger: '#F08A6E' });
    expect(Object.values(COLORS).map(c => c.toUpperCase())).not.toContain('#FF5A1F');
  });
});
