import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import { VerdictCard } from '../src/components/VerdictCard';
import { NOT_YET } from '../src/components/HomeCopy';
import { JudgesStatic, NOT_BUILT, REAL_VS_SIMULATED } from '../src/components/JudgesStatic';
import { VerifyContent } from '../src/components/VerifyContent';
import { VERIFIER_B_URL, E4B_TX } from '../src/lib/facts';

const wrap = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('VerdictCard', () => {
  it('shows BLOCK with a failed check and a not-checked check without calling it a pass', () => {
    const v: any = {
      verdict: 'BLOCK', labels: ['TEAM DEMO'], subject: { kind: 'agent', agentToken: '1716', badgeAddress: 'JyP9XHSN14FyNf5JMmunJ' },
      checks: [
        { id: 'badge', title: 'Badge', status: 'not_checked', detail: 'The official endpoint answered 429.', source: 'official endpoint' },
        { id: 'payee', title: 'Payee', status: 'fail', detail: 'Mismatch.', source: 'card' },
      ],
      coverage: { checked: ['payee'], not_checked: [{ id: 'badge', reason: '429' }], not_applicable: [], outOfScope: [] }, reasons: ['Mismatch.'], at: '2026-12-06T00:00:00Z',
    };
    wrap(<VerdictCard v={v} />);
    expect(screen.getByTestId('verdict-word')).toHaveTextContent('BLOCK');
    expect(screen.getByTestId('check-badge')).toHaveTextContent('not checked');
    expect(screen.getByTestId('check-badge')).not.toHaveTextContent('passed');
    expect(screen.getByTestId('check-payee')).toHaveTextContent('failed');
  });
});

describe('homepage and judges copy', () => {
  it('has a Not yet FAQ with plain answers', () => {
    expect(NOT_YET.length).toBeGreaterThanOrEqual(4);
    for (const x of NOT_YET) { expect(x.q.length).toBeGreaterThan(5); expect(x.a.length).toBeGreaterThan(20); }
  });
  it('judges: real vs simulated, not built, verifier B URL, no outside users claim', () => {
    expect(REAL_VS_SIMULATED.real.length).toBeGreaterThan(2); expect(REAL_VS_SIMULATED.simulated.length).toBeGreaterThan(1); expect(NOT_BUILT.length).toBeGreaterThan(2);
    wrap(<JudgesStatic />);
    const t = document.body.textContent ?? '';
    expect(t).toContain(VERIFIER_B_URL); expect(t).toMatch(/No outside users yet/i); expect(t).toContain(E4B_TX.slice(0, 12));
  });
  it('verify page has both badge curls, the bogus control and view_task', () => {
    wrap(<VerifyContent />);
    const t = document.body.textContent ?? '';
    expect(t).toContain('JyP9XHSN14FyNf5JMmunJ'); expect(t).toContain('JyP9XQ1FbDFYMQW1zcZx1');
    expect(t).toContain('"status":"absent"'); expect(t).toContain('view_task');
  });
  it('the prerendered dist/index.html (when built) holds the pain sentence', () => {
    let html = ''; try { html = readFileSync(resolve(process.cwd(), 'dist/index.html'), 'utf8'); } catch { return; }
    expect(html).toContain('cannot be somewhere physical');
  });
});
