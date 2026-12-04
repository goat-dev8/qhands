import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { anchorFromBlockItem } from '../src/anchor.js';
import { KEY_INDEX, ESCROW_THRESHOLD } from '../src/escrow.js';

/**
 * The escrow is 4 keys {agent=0, worker=1, verifierA=2, verifierB=3} with credential threshold 3.
 * The chain accepts a spend iff at least 3 distinct valid keys signed it. These tests enumerate every subset.
 */
const names = ['agent', 'worker', 'verifierA', 'verifierB'] as const;
const subsets = (): number[][] => { const out: number[][] = []; for (let m = 1; m < 16; m++) out.push([0, 1, 2, 3].filter(i => m & (1 << i))); return out; };
const valid = (s: number[]) => s.length >= ESCROW_THRESHOLD;
const isVerifier = (i: number) => i === KEY_INDEX.verifierA || i === KEY_INDEX.verifierB;
const isParty = (i: number) => i === KEY_INDEX.agent || i === KEY_INDEX.worker;

describe('escrow signer subsets (4 keys, threshold 3)', () => {
  it('the layout is the one the README claims', () => {
    expect(ESCROW_THRESHOLD).toBe(3);
    expect(names.map(n => KEY_INDEX[n])).toEqual([0, 1, 2, 3]);
  });
  it('there are 15 non-empty subsets, 10 invalid (size 1 or 2) and exactly 5 valid', () => {
    const all = subsets(); expect(all).toHaveLength(15);
    expect(all.filter(s => !valid(s))).toHaveLength(10); // 4 singles + 6 pairs
    expect(all.filter(valid).map(s => s.map(i => names[i]).join('+')).sort()).toEqual([
      'agent+verifierA+verifierB', 'agent+worker+verifierA', 'agent+worker+verifierA+verifierB', 'agent+worker+verifierB', 'worker+verifierA+verifierB',
    ].sort());
  });
  it('property 1: every valid subset contains at least one verifier key (no release or refund without the verifier service)', () => {
    for (const s of subsets().filter(valid)) expect(s.some(isVerifier), s.join()).toBe(true);
  });
  it('property 2: every valid subset contains at least one party key (the verifier alone can never move funds)', () => {
    for (const s of subsets().filter(valid)) expect(s.some(isParty), s.join()).toBe(true);
    expect(valid([2, 3])).toBe(false); // both verifier keys together are not enough
  });
  it('agent + worker without any verifier is invalid; both verifier keys are NOT required by the protocol (service policy only)', () => {
    expect(valid([0, 1])).toBe(false);
    expect(valid([0, 1, 2])).toBe(true); expect(valid([0, 1, 3])).toBe(true); // one verifier key suffices at protocol level
    expect(subsets().filter(valid).filter(s => s.includes(2) && s.includes(3))).toHaveLength(3); // only 3 of the 5 valid sets use both
  });
});

describe('anchor readback of a sponsored RegisterData (recorded from testnet)', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/anchor-sponsored-summary.json', import.meta.url), 'utf8'));
  it('the recorded summary has the sponsored shape: dataRegistered.data, no events array', () => {
    expect(fx.item.outcome.summary.dataRegistered.data).toMatch(/^484e4431[0-9a-f]{64}$/);
    expect(fx.item.outcome.summary.events).toBeUndefined();
    expect(fx.item.outcome.summary.sponsor).toBeTruthy();
  });
  it('finds the data and matches the expected HND1 + hash', () => {
    const data = fx.item.outcome.summary.dataRegistered.data as string;
    const r = anchorFromBlockItem(fx.item, data);
    expect(r.found).toBe(true); expect(r.matches).toBe(true); expect(r.dataHex).toBe(data); expect(r.blockHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('a different expected hash does not match (bogus control)', () => {
    const r = anchorFromBlockItem(fx.item, '484e4431' + '00'.repeat(32));
    expect(r.found).toBe(true); expect(r.matches).toBe(false);
  });
  it('a summary without registered data is "not found", never a match', () => {
    expect(anchorFromBlockItem({ outcome: { summary: { type: 'accountTransaction' }, blockHash: 'x' } }, 'ab')).toEqual({ found: false, matches: false });
  });
  it('the older events[] shape is still understood', () => {
    const r = anchorFromBlockItem({ outcome: { blockHash: 'b', summary: { events: [{ tag: 'DataRegistered', data: { hex: '484E44310a' } }] } } }, '484e44310a');
    expect(r.found && r.matches).toBe(true);
  });
});
