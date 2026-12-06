import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('feature ledger', () => {
  it('every route that existed before the redesign is still routed, plus /app', () => {
    const app = read('src/App.tsx');
    const routes = ['/try', '/attack', '/w', '/w/task/:id', '/w/me', '/agents/:token', '/agents/:token/owner', '/agents/:token/business', '/p/:sid', '/consent', '/proof', '/proof/:taskId', '/verdict', '/impostor', '/revoke', '/verify', '/audit', '/integration', '/judges', '/roadmap', '/quantum', '/app'];
    for (const r of routes) expect(app, r).toContain(`path="${r.slice(1)}"`);
  });
  it('the sidebar keeps a link to every main and proof page', () => {
    const l = read('src/components/Layout.tsx');
    for (const to of ['/app', '/try', '/w/me', '/w', '/agents/1716', '/attack', '/verdict', '/verify', '/audit', '/judges', '/integration', '/roadmap']) expect(l).toContain(to);
  });
});

describe('reduced motion', () => {
  it('the stylesheet turns every identity animation off and keeps the final state visible', () => {
    const css = read('src/styles.css');
    const i = css.lastIndexOf('prefers-reduced-motion');
    expect(i).toBeGreaterThan(0);
    const block = css.slice(i);
    for (const c of ['.rise', '.rv', '.dp', '.contours']) expect(block).toContain(c);
  });
  it('motion helpers respect the user setting', () => {
    expect(read('src/design/motion.tsx')).toContain('useReducedMotion');
    expect(read('src/components/Layout.tsx')).toContain('reducedMotion="user"');
  });
});
