import { describe, it, expect } from 'vitest';
import { checkProof, haversineM, newNonceWord, type ProofTask, type ProofMeta } from '../src/proofChecks.js';
import { randomBytes } from 'node:crypto';

const now = new Date('2026-12-03T12:30:00.000Z');
const task: ProofTask = { nonceWord: 'amber-falcon-4711', nonceIssuedAt: '2026-12-03T12:00:00.000Z', deadline: '2026-12-03T14:00:00.000Z', lat: 55.6761, lon: 12.5683, radiusM: 300, minDwellSeconds: 20, nonceMaxAgeSeconds: 7200 };
const good: ProofMeta = { nonceWord: 'amber-falcon-4711', capturedAt: '2026-12-03T12:25:00.000Z', lat: 55.6762, lon: 12.5684, dwellSeconds: 45 };

describe('proof checks', () => {
  it('accepts a good proof', () => { const r = checkProof(task, good, now); expect(r.ok).toBe(true); if (r.ok) expect(r.distanceM).toBeLessThan(30); });
  it('refuses a wrong nonce', () => { expect(checkProof(task, { ...good, nonceWord: 'amber-falcon-4712' }, now)).toMatchObject({ ok: false, code: 'wrong_nonce' }); });
  it('refuses an empty or prefix nonce', () => { expect(checkProof(task, { ...good, nonceWord: 'amber-falcon' }, now)).toMatchObject({ code: 'wrong_nonce' }); });
  it('refuses an old nonce (expired)', () => { expect(checkProof(task, good, new Date('2026-12-03T14:30:00.000Z'))).toMatchObject({ ok: false, code: 'stale_nonce' }); });
  it('refuses a photo captured before the nonce was issued', () => { expect(checkProof(task, { ...good, capturedAt: '2026-12-03T11:59:59.000Z' }, now)).toMatchObject({ code: 'capture_before_nonce' }); });
  it('refuses a capture after the deadline', () => { expect(checkProof({ ...task, nonceMaxAgeSeconds: 86400 }, { ...good, capturedAt: '2026-12-03T14:00:01.000Z' }, new Date('2026-12-03T14:01:00.000Z'))).toMatchObject({ code: 'capture_after_deadline' }); });
  it('accepts a capture exactly at the deadline', () => { expect(checkProof({ ...task, nonceMaxAgeSeconds: 86400 }, { ...good, capturedAt: '2026-12-03T14:00:00.000Z' }, new Date('2026-12-03T14:00:30.000Z')).ok).toBe(true); });
  it('refuses a capture time in the future', () => { expect(checkProof(task, { ...good, capturedAt: '2026-12-03T13:30:00.000Z' }, now)).toMatchObject({ code: 'capture_in_future' }); });
  it('refuses coordinates outside the radius', () => { const r = checkProof(task, { ...good, lat: 55.69, lon: 12.57 }, now); expect(r).toMatchObject({ ok: false, code: 'out_of_radius' }); });
  it('accepts coordinates right at the radius edge, refuses just outside', () => {
    const d = 0.003; // about 330 m of latitude
    const near = checkProof(task, { ...good, lat: task.lat + 0.0026, lon: task.lon }, now); const far = checkProof(task, { ...good, lat: task.lat + d, lon: task.lon }, now);
    expect(near.ok).toBe(true); expect(far.ok).toBe(false);
  });
  it('refuses NaN coordinates (never passes silently)', () => { expect(checkProof(task, { ...good, lat: NaN }, now).ok).toBe(false); });
  it('refuses too short a dwell', () => { expect(checkProof(task, { ...good, dwellSeconds: 5 }, now)).toMatchObject({ code: 'dwell_too_short' }); });
  it('refuses an unparsable time', () => { expect(checkProof(task, { ...good, capturedAt: 'yesterday' }, now)).toMatchObject({ code: 'bad_time' }); });
  it('haversine is about 111.2 km per degree of latitude', () => { expect(Math.round(haversineM(0, 0, 1, 0) / 1000)).toBe(111); expect(haversineM(10, 10, 10, 10)).toBe(0); });
  it('nonce words look like word-word-number and differ', () => { const a = newNonceWord(randomBytes), b = newNonceWord(randomBytes); expect(a).toMatch(/^[a-z]+-[a-z]+-\d{4}$/); expect(a === b && a === newNonceWord(randomBytes)).toBe(false); });
});
