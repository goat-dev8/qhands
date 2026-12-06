import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { deriveSteps, hireCurrentFromJob, hireCurrentFromStatus, workCurrent, HIRE_STEPS, WORK_STEPS, nextLabel } from '../src/design/journeys';
import { Stepper } from '../src/design/Stepper';

const job = (done: string[]) => ['hire', 'who', 'accept', 'escrow', 'locked', 'proof', 'verify', 'approve', 'release', 'anchor', 'replay'].map(key => ({ key, status: done.includes(key) ? 'done' : 'pending' }));
describe('stepper derivation', () => {
  it('uses the same five hire words and six work words everywhere', () => {
    expect([...HIRE_STEPS]).toEqual(['Ask', 'Lock the wage', 'Accepted', 'Photo sealed', 'Four keys release']);
    expect([...WORK_STEPS]).toEqual(['Connect wallet', 'Prove 18+ and country', 'Pick a task', 'Accept', 'Take the photo', 'Get paid']);
  });
  it('maps the real job steps onto the hire words', () => {
    expect(hireCurrentFromJob(undefined)).toBe(0);
    expect(hireCurrentFromJob(job(['hire']))).toBe(0);
    expect(hireCurrentFromJob(job(['hire', 'who']))).toBe(1);
    expect(hireCurrentFromJob(job(['hire', 'who', 'accept']))).toBe(1);
    expect(hireCurrentFromJob(job(['hire', 'who', 'accept', 'escrow', 'locked']))).toBe(3);
    expect(hireCurrentFromJob(job(['hire', 'who', 'accept', 'escrow', 'locked', 'proof', 'verify', 'approve']))).toBe(4);
    expect(hireCurrentFromJob(job(['hire', 'who', 'accept', 'escrow', 'locked', 'proof', 'verify', 'approve', 'release']))).toBe(5);
  });
  it('maps task statuses and the worker journey from real state', () => {
    expect(hireCurrentFromStatus('posted')).toBe(1); expect(hireCurrentFromStatus('escrow_funded')).toBe(3); expect(hireCurrentFromStatus('released')).toBe(5);
    expect(workCurrent({ connected: false, verified: false })).toBe(0);
    expect(workCurrent({ connected: true, verified: false })).toBe(1);
    expect(workCurrent({ connected: true, verified: true })).toBe(2);
    expect(workCurrent({ connected: true, verified: true, taskStatus: 'posted' })).toBe(3);
    expect(workCurrent({ connected: true, verified: true, taskStatus: 'escrow_funded' })).toBe(4);
    expect(workCurrent({ connected: true, verified: true, taskStatus: 'released' })).toBe(6);
    expect(nextLabel(WORK_STEPS, 2)).toBe('Pick a task'); expect(nextLabel(WORK_STEPS, 6)).toBe('Done');
  });
  it('derives done / now / next and renders them, with step n of m for phones', () => {
    expect(deriveSteps(HIRE_STEPS, 2).map(s => s.state)).toEqual(['done', 'done', 'now', 'next', 'next']);
    render(<Stepper labels={HIRE_STEPS} current={2} label="Hire journey" />);
    expect(screen.getAllByRole('listitem').filter(l => l.getAttribute('aria-current') === 'step')).toHaveLength(1);
    expect(screen.getByText('Step 3 of 5')).toBeInTheDocument();
  });
});
