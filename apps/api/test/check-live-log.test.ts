import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { formatLog, logName, type Row } from '../../../scripts/lib/check-live-log.js';

const rows: Row[] = [{ id: 'L1', verdict: 'PASS', claim: 'a', detail: 'd1' }, { id: 'L2', verdict: 'UNKNOWN', claim: 'b', detail: 'd2' }, { id: 'L3', verdict: 'FAIL', claim: 'c', detail: 'd3' }];
describe('check:live run log', () => {
  it('names the file by UTC date and lists every claim id with its verdict; the headline count equals the claims', () => {
    const now = new Date('2026-12-06T23:59:00Z'); expect(logName(now)).toBe('check-live-2026-12-06.log');
    const t = formatLog(rows, { web: 'w', api: 'a', now, commit: 'abc1234' });
    expect(t.split('\n')[0]).toBe('check:live  3 claims: 1 PASS, 1 FAIL, 1 UNKNOWN');
    for (const r of rows) expect(t).toContain(`${r.verdict.padEnd(7)} ${r.id}  ${r.claim}`);
    expect(t).toContain('repository commit abc1234');
  });
  it('check-live.ts has the --log mode and still registers its claims through claim(', () => {
    const src = readFileSync(new URL('../../../scripts/check-live.ts', import.meta.url), 'utf8');
    expect(src).toContain("process.argv.includes('--log')"); expect((src.match(/^await claim\(/gm) ?? []).length).toBeGreaterThan(10);
  });
});
