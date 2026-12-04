import { describe, it, expect } from 'vitest';
import { realRunSteps } from '../src/lib/realRun';

describe('real run step strip', () => {
  it('starts at Connect with nothing done', () => {
    const r = realRunSteps(null, undefined, []);
    expect(r.steps.map(s => s[1])).toEqual([false, false, false, false, false]);
    expect(r.current).toBe(0);
  });
  it('moves to Verify once an account is set, and to Take a task once verified', () => {
    expect(realRunSteps('4A9h', 'NONE', []).current).toBe(1);
    expect(realRunSteps('4A9h', 'V1', []).current).toBe(2);
    expect(realRunSteps('4A9h', 'DEV_DEMO', [{ status: 'posted' }]).current).toBe(2);
  });
  it('marks taken, paid and proof only from real task states', () => {
    expect(realRunSteps('4A9h', 'V1', [{ status: 'escrow_funded' }]).current).toBe(3);
    expect(realRunSteps('4A9h', 'V1', [{ status: 'released', receipt: null }]).current).toBe(4);
    const all = realRunSteps('4A9h', 'V1', [{ status: 'released', receipt: { envelope: {} } }]);
    expect(all.steps.every(s => s[1])).toBe(true);
    expect(all.current).toBe(-1);
  });
});
