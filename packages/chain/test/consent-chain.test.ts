import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConsentLedger, verifyConsent, hireHumanQuestion, consentAnchorHex, questionHashHex } from '../src/index.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const TX = '9a'.repeat(32);

describe('consent chain helpers', () => {
  it('hireHumanQuestion builds the same question text as the MCP hire_human door', () => {
    const q = hireHumanQuestion({ agentToken: '1716', question: 'Is it open?', place: { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' }, radiusM: 300, wageMicro: '2000000', deadline: '2026-12-10T10:00:00.000Z' });
    expect(q).toEqual({ v: 1, kind: 'hire_human', agentToken: '1716', task: 'Is it open? @ Cafe Ruby 55.6761,12.5683 r=300m', wageMicro: '2000000', worker: 'verified human near the place', deadline: '2026-12-10T10:00:00.000Z' });
    expect(hireHumanQuestion({ agentToken: '1', question: 'x?', place: { lat: 1, lon: 2 }, radiusM: 50, wageMicro: '1', deadline: 'd' }).task).toBe('x? @  1,2 r=50m');
  });
  it('verifyConsent with consume:false checks without using the anchor up', async () => {
    const q = hireHumanQuestion({ agentToken: '1716', question: 'Is it open?', place: { lat: 1, lon: 2, label: 'L' }, radiusM: 300, wageMicro: '2000000', deadline: '2026-12-10T10:00:00.000Z' });
    const ledger = new ConsentLedger(); const read = async () => ({ found: true, dataHex: consentAnchorHex(questionHashHex(q)), sender: OWNER, blockTimeMs: Date.now() });
    expect((await verifyConsent({ txHash: TX, question: q, ownerAccount: OWNER, ledger, read, consume: false })).ok).toBe(true);
    expect(ledger.has(TX)).toBe(false);
    expect((await verifyConsent({ txHash: TX, question: q, ownerAccount: OWNER, ledger, read })).ok).toBe(true);
    expect(await verifyConsent({ txHash: TX, question: q, ownerAccount: OWNER, ledger, read })).toMatchObject({ ok: false, code: 'replayed' });
  });
  it('two ledgers on one file see the entries the other used; tryConsume refuses a second use', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'qh-ledger-')), 'consent-ledger.json');
    const a = new ConsentLedger(file), b = new ConsentLedger(file);
    expect(a.tryConsume(TX)).toBe(true);
    expect(b.has(TX)).toBe(true); expect(b.tryConsume(TX)).toBe(false);
    b.consume('ab'.repeat(32)); expect(a.has('AB'.repeat(32))).toBe(true); expect(a.has(TX)).toBe(true);
    expect(new ConsentLedger(file).has(TX)).toBe(true);
  });
});
