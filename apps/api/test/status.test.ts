import { describe, it, expect } from 'vitest';
import { STATUSES, TRANSITIONS, canTransition, assertTransition, IllegalTransition, isTerminal, type Status } from '../src/status.js';

const LEGAL: [Status, Status][] = [
  ['posted', 'accepted'], ['posted', 'cancelled'], ['accepted', 'escrow_funded'], ['accepted', 'cancelled'],
  ['escrow_funded', 'proof_submitted'], ['escrow_funded', 'refunded'], ['proof_submitted', 'approved'], ['proof_submitted', 'rejected'], ['proof_submitted', 'released'],
  ['approved', 'released'], ['rejected', 'disputed'], ['rejected', 'refunded'], ['rejected', 'released'], ['disputed', 'released'], ['disputed', 'refunded'],
];

describe('status machine', () => {
  it('has exactly the documented legal transitions', () => {
    const actual = Object.entries(TRANSITIONS).flatMap(([f, ts]) => ts.map(t => `${f}>${t}`)).sort();
    expect(actual).toEqual(LEGAL.map(([f, t]) => `${f}>${t}`).sort());
  });
  const all = STATUSES.flatMap(f => STATUSES.map(t => [f, t] as [Status, Status]));
  const legal = new Set(LEGAL.map(([f, t]) => `${f}>${t}`));
  for (const [f, t] of all) {
    const isLegal = legal.has(`${f}>${t}`);
    it(`${f} -> ${t} is ${isLegal ? 'legal' : 'ILLEGAL'}`, () => {
      expect(canTransition(f, t)).toBe(isLegal);
      if (isLegal) expect(() => assertTransition(f, t)).not.toThrow();
      else expect(() => assertTransition(f, t)).toThrow(IllegalTransition);
    });
  }
  it('terminal states have no exits', () => { for (const s of ['released', 'refunded', 'cancelled'] as Status[]) expect(isTerminal(s)).toBe(true); expect(isTerminal('posted')).toBe(false); });
  it('the main line is reachable: posted to released', () => {
    const path: Status[] = ['posted', 'accepted', 'escrow_funded', 'proof_submitted', 'approved', 'released'];
    for (let i = 0; i < path.length - 1; i++) expect(canTransition(path[i], path[i + 1])).toBe(true);
  });
  it('money can never be paid without a proof step except via the documented exits', () => {
    expect(canTransition('escrow_funded', 'released')).toBe(false);
    expect(canTransition('accepted', 'released')).toBe(false);
    expect(canTransition('posted', 'released')).toBe(false);
  });
});
