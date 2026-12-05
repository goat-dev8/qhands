import { describe, expect, it } from 'vitest';
import { phoneSteps } from '../src/lib/phoneSteps';

const sent = { locationShared: true, photoSent: true, grantReady: true };
const last = (s: any, t: any) => phoneSteps(s, t)[4];

describe('phone stepper step 5', () => {
  it('reads Paid and is done only when the task is released', () => {
    expect(last(sent, { status: 'released' })).toEqual({ n: 5, label: 'Paid', state: 'done' });
  });
  it('a refused photo check reads Not paid in the refused style, never Paid', () => {
    const p = last({ ...sent, photoCheck: { status: 'refused' } }, { status: 'proof_submitted' });
    expect(p.label).toBe('Not paid'); expect(p.state).toBe('refused');
  });
  it('a dispute or rejection reads Not paid', () => {
    for (const status of ['disputed', 'rejected']) expect(last(sent, { status })).toMatchObject({ label: 'Not paid', state: 'refused' });
  });
  it('a sent photo still under review is not shown as Paid', () => {
    expect(last(sent, { status: 'proof_submitted' })).toMatchObject({ label: 'In review', state: 'current' });
    expect(last({ ...sent, photoCheck: { status: 'paid' } }, { status: 'proof_submitted' }).label).not.toBe('Paid');
  });
  it('before the photo, step 5 is a pending payment step and never reads Paid', () => {
    expect(last({ locationShared: true, grantReady: true }, { status: 'funded' })).toMatchObject({ label: 'Payment', state: 'todo' });
  });
});
