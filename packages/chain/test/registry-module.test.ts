import { describe, it, expect } from 'vitest';
import { checkBadge } from '../src/registry.js';

describe('registry module reference (G12)', () => {
  it('a registry running another module makes every badge invalid, before any card is read', async () => {
    const r = await checkBadge('1716', { moduleRef: async () => 'ff'.repeat(32), fetcher: async () => { throw new Error('must not fetch'); } });
    expect(r.state).toBe('invalid'); expect(r.reason).toMatch(/not the CIS-8004 module/);
  });
  it('a failed module read is unknown, not a verdict', async () => {
    const r = await checkBadge('1716', { moduleRef: async () => { throw new Error('node down'); } });
    expect(r.state).toBe('unknown');
  });
});
