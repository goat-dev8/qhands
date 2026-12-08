import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHECKS, evaluate, maskNoise, normalize, readRepoFile, runLedger, ROOT, type FactCheck } from '../../../scripts/fact-ledger.js';

const fx = (n: string) => readFileSync(new URL(`./fixtures/fact-ledger/${n}`, import.meta.url), 'utf8');
const facts = JSON.parse(fx('FACTS.json'));
const keys: FactCheck = { id: 'k', source: 'x', anchor: /locked \((\w+) keys, all \w+ needed\)/, fact: 'custody.v3.keys' };
const v: FactCheck = { id: 'v', source: 'x', anchor: /New tasks use custody v(\d)/, fact: 'custody.newTasks', all: true };
const date: FactCheck = { id: 'd', source: 'x', anchor: /Checked on (\d{1,2} \w+ \d{4})/, fact: 'checkedOn', kind: 'date' };

describe('fact ledger', () => {
  it('passes a document that states each fact as FACTS has it (word numerals and markdown marks read as plain)', () => {
    for (const c of [keys, v, date]) expect(evaluate(c, fx('good.md'), facts).verdict).toBe('PASS');
    expect(evaluate(keys, fx('good.md'), facts).found).toBe(4);
  });
  it('fails a value that differs from FACTS, and a stale second statement of a fact checked everywhere', () => {
    const r = evaluate(keys, fx('stale.md'), facts); expect(r.verdict).toBe('FAIL'); expect(r.found).toBe(5);
    const s = evaluate(v, fx('stale.md'), facts); expect(s.verdict).toBe('FAIL'); expect(s.found).toEqual([3, 2]);
    expect(evaluate(date, fx('stale.md'), facts).verdict).toBe('FAIL');
  });
  it('a missing anchor is UNKNOWN, an unreadable source is UNKNOWN, an unknown FACTS key fails', () => {
    expect(evaluate({ ...keys, anchor: /nowhere (\d) keys/ }, fx('good.md'), facts).verdict).toBe('UNKNOWN');
    expect(evaluate(keys, null, facts).verdict).toBe('UNKNOWN');
    expect(evaluate({ ...keys, fact: 'custody.v9.keys' }, fx('good.md'), facts).verdict).toBe('FAIL');
  });
  it('an anchor that matches two places fails unless the check is marked all', () => {
    const twice = 'locked (4 keys, all 4 needed) and locked (4 keys, all 4 needed)';
    expect(evaluate(keys, twice, facts).verdict).toBe('FAIL');
    expect(evaluate({ ...keys, all: true }, twice, facts).verdict).toBe('PASS');
  });
  it('never captures dates, px, durations or hashes', () => {
    const m = maskNoise('on 6 December 2026, 2026-12-06T10:00:00Z, December 6, 2026, 14px, 4 s, 20000 ms, 24 h, 4abc4def0 and 4 keys');
    expect(m).not.toMatch(/2026|14|20000|24|4abc/);
    expect(m).toMatch(/4 keys/);
    const grab: FactCheck = { id: 'n', source: 'x', anchor: /(\d+)/, fact: 'custody.v3.keys', all: true };
    expect(evaluate(grab, 'width 12px, wait 30 s, sha 3f9a0c1d2e', facts).verdict).toBe('UNKNOWN');
  });
  it('normalizes word numerals and mapped phrases', () => {
    expect(normalize('Four', 'number')).toBe(4); expect(normalize('5', 'number')).toBe(5);
    expect(normalize('the hirer has no key', 'text', { 'the hirer has no key': false })).toBe(false);
  });
  it('reads JSON answers by path; kind min accepts larger totals', () => {
    const audit = { totals: { refundedMicro: '1000000', releasedMicro: '27000000' } };
    expect(evaluate({ id: 'a', source: 'prod:api:/audit', json: 'totals.refundedMicro', fact: 'eudemo.refundedMicro', kind: 'text' }, audit, facts).verdict).toBe('PASS');
    expect(evaluate({ id: 'b', source: 'prod:api:/audit', json: 'totals.releasedMicro', fact: 'eudemo.releasedMicroAtLeast', kind: 'min' }, audit, facts).verdict).toBe('PASS');
    expect(evaluate({ id: 'c', source: 'prod:api:/audit', json: 'totals.releasedMicro', fact: 'eudemo.releasedMicroAtLeast', kind: 'min' }, { totals: { releasedMicro: '25000000' } }, facts).verdict).toBe('FAIL');
  });
  it('a glob source reads the newest matching file', () => {
    const d = mkdtempSync(join(tmpdir(), 'ledger-')); mkdirSync(join(d, 'evidence'));
    writeFileSync(join(d, 'evidence/check-live-2026-12-01.log'), 'check:live  20 claims: x\n');
    writeFileSync(join(d, 'evidence/check-live-2026-12-08.log'), 'check:live  21 claims: x\n');
    expect(readRepoFile(d, 'evidence/check-live-*.log')).toMatch(/21 claims/);
    expect(readRepoFile(d, 'evidence/none-*.log')).toBeNull();
  });
  it('every named check has a unique id, one capture group (or a json path) and a key that exists in docs/FACTS.json', () => {
    const real = JSON.parse(readFileSync(join(ROOT, 'docs/FACTS.json'), 'utf8'));
    expect(new Set(CHECKS.map(c => c.id)).size).toBe(CHECKS.length);
    for (const c of CHECKS) {
      expect(c.anchor || c.json, c.id).toBeTruthy();
      if (c.anchor) expect(new RegExp(c.anchor.source + '|').exec('')!.length - 1, c.id).toBe(1);
      expect(c.fact.split('.').reduce((o: any, k) => o?.[k], real), c.id).not.toBeUndefined();
    }
  });
  it('the repository documents owned by the ledger agree with FACTS (copy outside them is reported, not asserted here)', async () => {
    const rows = await runLedger({ checks: CHECKS.filter(c => /^(README|JUDGES|docs\/)/.test(c.source)) });
    expect(rows.filter(r => r.verdict !== 'PASS')).toEqual([]);
  });
});
