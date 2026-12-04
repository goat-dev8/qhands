import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redact, safeErr, registerSecret, ChainError, classify } from '../src/redact.js';
import { SponsorBudget, BudgetExceeded } from '../src/sponsor.js';
import { CredentialIndexAllocator, CredentialIndexExhausted, MIN_FREE_CREDENTIALS } from '../src/accounts.js';
import { defaultConfig } from '../src/config.js';
import { anchorBytes, anchorFromHash, ANCHOR_PREFIX } from '../src/anchor.js';
import { buildTransfer, type TransferParams } from '../src/tx.js';
import { newEdKey, publicKeyOf, accountSignerFrom, localKeySigner } from '../src/keys.js';
import { withRetry } from '../src/client.js';
import { createHash } from 'node:crypto';

const SEED = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

describe('redactor', () => {
  it('removes a 12 word seed-like phrase', () => { expect(redact(`oops ${SEED} leaked`)).not.toContain('abandon'); expect(redact(`oops ${SEED} leaked`)).toContain('<words>'); });
  it('removes a 24 word phrase', () => { const p = (SEED + ' ' + SEED).replace(/ability/g, 'abilityx'); expect(redact(p)).not.toContain('absurd'); });
  it('removes 64+ hex (keys and seeds)', () => { const k = 'a1'.repeat(32); expect(redact('key ' + k)).not.toContain(k); expect(redact('x' + 'b2'.repeat(64))).not.toMatch(/b2b2b2b2/); });
  it('removes registered exact secrets even when short and unusual', () => { registerSecret('Sup3r-Secret-Token'); expect(redact('Authorization: Sup3r-Secret-Token ok')).not.toContain('Sup3r'); });
  it('removes key=value style secrets', () => { expect(redact('failed with private_key=abc123 here')).not.toContain('abc123'); expect(redact('token: hunter2')).not.toContain('hunter2'); });
  it('removes long base64-like tokens', () => { expect(redact('Bearer ' + 'Zz9'.repeat(20))).toContain('<long>'); });
  it('safeErr redacts the message of an SDK-style error that echoes a seed', () => {
    const e = Object.assign(new Error(`invalid mnemonic: ${SEED}`), { code: 'X' });
    expect(safeErr(e)).not.toContain('abandon');
  });
  it('ChainError keeps no cause and a redacted message', () => {
    const ce = new ChainError(new Error('bad ' + SEED));
    expect(ce.message).not.toContain('abandon'); expect((ce as any).cause).toBeUndefined();
  });
  it('a seed phrase in a nested JSON error body is also removed', () => {
    expect(redact(JSON.stringify({ error: { detail: `seed ${SEED}` } }))).not.toContain('absorb');
  });
  it('leaves normal text and tx hashes (64 hex followed by nothing) handled: tx hashes are redacted too, by design', () => {
    expect(redact('node said Verification failed')).toBe('node said Verification failed');
  });
  it('classifies node rejections and transient errors', () => {
    expect(classify({ code: 'INVALID_ARGUMENT', message: 'Verification failed' })).toBe('node_rejected');
    expect(classify({ code: 'UNAVAILABLE', message: 'HTTP 429' })).toBe('transient');
    expect(classify(new Error('ECONNRESET'))).toBe('transient');
  });
  it('withRetry retries transient errors, never node rejections', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw Object.assign(new Error('Verification failed'), { code: 'INVALID_ARGUMENT' }); }, { tries: 3, baseMs: 1 })).rejects.toThrow();
    expect(n).toBe(1);
    let m = 0;
    const v = await withRetry(async () => { m++; if (m < 3) throw Object.assign(new Error('HTTP 429'), { code: 'UNAVAILABLE' }); return 'ok'; }, { tries: 5, baseMs: 1 });
    expect(v).toBe('ok'); expect(m).toBe(3);
  });
});

describe('sponsor budget guard', () => {
  const limits = { perAgentDailyTx: 2, perWorkerDailyTx: 3, perAgentDailyMicroCcd: 20_000_000, perWorkerDailyMicroCcd: 20_000_000, globalDailyMicroCcd: 30_000_000 };
  let b: SponsorBudget;
  beforeEach(() => { b = new SponsorBudget({ limits, inMemory: true }); });
  it('allows within limits and counts', () => { b.assertAllowed({ agent: 'a1', worker: 'w1' }); b.record({ agent: 'a1', worker: 'w1' }, 7_000_000n); expect(b.snapshot().agent['a1'].tx).toBe(1); });
  it('blocks an agent over its daily tx limit', () => { b.record({ agent: 'a1' }, 1n); b.record({ agent: 'a1' }, 1n); expect(() => b.assertAllowed({ agent: 'a1' })).toThrow(BudgetExceeded); b.assertAllowed({ agent: 'a2' }); });
  it('blocks a worker over its daily CCD limit', () => { b.record({ worker: 'w1' }, 20_000_000n); expect(() => b.assertAllowed({ worker: 'w1' })).toThrow(/worker w1/); });
  it('blocks everyone over the global limit', () => { b.record({ agent: 'x' }, 30_000_000n); expect(() => b.assertAllowed({ agent: 'y' })).toThrow(/global/); });
  it('the shipped config file parses', () => { expect(new SponsorBudget({ inMemory: true }).limits.perAgentDailyTx).toBeGreaterThan(0); });
});

describe('credential index allocator', () => {
  it('raises a clear error when fewer than 10 are left', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hands-'));
    const used = Array.from({ length: 201 - (MIN_FREE_CREDENTIALS - 1) }, (_, i) => i); // 9 free
    writeFileSync(join(dir, 'cred-index.json'), JSON.stringify({ identity: 1, used, checked: [], scannedAt: 'now' }));
    const a = new CredentialIndexAllocator({ ...defaultConfig(), dataDir: dir });
    await expect(a.allocate()).rejects.toThrow(CredentialIndexExhausted);
    await expect(a.allocate()).rejects.toThrow(/fewer|Only 9/i);
    expect(await a.remaining()).toBe(9);
  });
});

describe('anchor encoding', () => {
  it('is "HND1" + sha256 = 36 bytes', () => {
    const b = anchorBytes(new TextEncoder().encode('x'));
    expect(b.length).toBe(36); expect(b.subarray(0, 4).toString()).toBe(ANCHOR_PREFIX);
    expect(b.subarray(4).toString('hex')).toBe(createHash('sha256').update('x').digest('hex'));
    expect(anchorFromHash('ab'.repeat(32)).toString('hex')).toBe('484e4431' + 'ab'.repeat(32));
  });
});

describe('transaction construction', () => {
  const k = [newEdKey(), newEdKey(), newEdKey()];
  it('public key derivation is consistent', () => { expect(publicKeyOf(k[0].signingKey)).toBe(k[0].publicKey); });
  it('builds a sponsored multi-sig transfer with the declared number of signatures', () => {
    const p: TransferParams = { sender: '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv', recipient: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3', micro: '1500000', nonce: '5', expirySec: 1900000000, numSignatures: 3, sponsor: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE' };
    const tx = buildTransfer(p);
    expect(tx.header.numSignatures).toBe(3n); expect(tx.header.sponsor?.account.address).toBe(p.sponsor);
  });
  it('rejects duplicate key indexes in a signer set', () => { expect(() => accountSignerFrom([localKeySigner(1, k[0].signingKey), localKeySigner(1, k[1].signingKey)])).toThrow(); });
});
