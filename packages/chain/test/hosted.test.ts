import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { accountKeyHex, addressForCredNumber, hd, derivedSecretHex, roleSigningKeyHex, pgliteSql, StateSync, parseIdentitySecrets } from '../src/index.js';

const KEY = 'ab'.repeat(32);
afterEach(() => { for (const k of Object.keys(process.env)) if (k.startsWith('QHANDS_CRED_') || k === 'QHANDS_HOSTED') delete process.env[k]; });

describe('hosted mode takes keys from the environment, never from a seed', () => {
  it('role keys and addresses come from QHANDS_CRED_KEY_n / QHANDS_CRED_ADDR_n', async () => {
    process.env.QHANDS_HOSTED = '1'; process.env.QHANDS_CRED_KEY_4 = KEY; process.env.QHANDS_CRED_ADDR_4 = 'addr-agent';
    expect(accountKeyHex(0, 4)).toBe(KEY);
    expect(roleSigningKeyHex('agent')).toBe(KEY);
    expect((await addressForCredNumber(0, 4)).address).toBe('addr-agent');
  });
  it('a missing role key is an error, not a silent fallback to a seed', () => {
    process.env.QHANDS_HOSTED = '1';
    expect(() => accountKeyHex(0, 5)).toThrow(/does not hold the seed/);
    expect(() => hd()).toThrow(/does not hold the seed/);
    expect(() => derivedSecretHex('verifier-hmac')).toThrow(/set the environment variable/);
  });
  it('refuses a malformed key', () => {
    process.env.QHANDS_CRED_KEY_6 = 'nothex';
    expect(() => accountKeyHex(0, 6)).toThrow(/64 hex/);
  });
  it('identity secrets reject a credential number they do not cover', () => {
    const s = parseIdentitySecrets(JSON.stringify({ identity: 0, idCredSec: 'aa', prfKey: 'bb', sigBlinding: 'cc', idObject: {}, attributeRandomness: { '20': { dob: 'ee' } } }));
    expect(s.attributeRandomness(20)).toEqual({ dob: 'ee' });
    expect(() => s.attributeRandomness(21)).toThrow(/do not cover/);
  });
});

describe('StateSync keeps state files in Postgres', () => {
  const kek = Buffer.alloc(32, 7);
  it('restores after a restart, writes only changed files, and stores nothing readable', async () => {
    const db = new PGlite(); const sql = pgliteSql(db as never);
    const dirA = mkdtempSync(join(tmpdir(), 'qh-a-')), dirB = mkdtempSync(join(tmpdir(), 'qh-b-'));
    const a = new StateSync(sql, 'api', kek, dirA, ['x.json', 'hands.db']);
    await a.init(); await a.restore();
    writeFileSync(join(dirA, 'x.json'), '{"secret":"PLAINTEXT-MARKER"}');
    a.providers.set('hands.db', () => Buffer.from('sqlite-bytes-1'));
    expect(await a.flush()).toBe(2);
    expect(await a.flush()).toBe(0);
    a.providers.set('hands.db', () => Buffer.from('sqlite-bytes-2'));
    expect(await a.flush()).toBe(1);
    const raw = (await sql.query<{ data: Buffer }>('SELECT data FROM qh_state')).rows.map(r => Buffer.from(r.data).toString('latin1')).join('');
    expect(raw).not.toContain('PLAINTEXT-MARKER');
    // a fresh machine (new empty directory) restores both files
    const b = new StateSync(sql, 'api', kek, dirB, ['x.json', 'hands.db']);
    await b.init();
    expect((await b.restore()).sort()).toEqual(['hands.db', 'x.json']);
    expect(readFileSync(join(dirB, 'x.json'), 'utf8')).toContain('PLAINTEXT-MARKER');
    expect(readFileSync(join(dirB, 'hands.db'), 'utf8')).toBe('sqlite-bytes-2');
  });
  it('a different namespace or key cannot read it', async () => {
    const db = new PGlite(); const sql = pgliteSql(db as never);
    const dir = mkdtempSync(join(tmpdir(), 'qh-c-'));
    const a = new StateSync(sql, 'verifier', kek, dir, ['k.json']); await a.init(); await a.restore();
    writeFileSync(join(dir, 'k.json'), 'v1'); await a.flush();
    const other = new StateSync(sql, 'api', kek, mkdtempSync(join(tmpdir(), 'qh-d-')), ['k.json']); await other.init();
    expect(await other.restore()).toEqual([]);
    const wrongKey = new StateSync(sql, 'verifier', Buffer.alloc(32, 9), mkdtempSync(join(tmpdir(), 'qh-e-')), ['k.json']); await wrongKey.init();
    await expect(wrongKey.restore()).rejects.toThrow();
    expect(existsSync(join(dir, 'k.json'))).toBe(true);
  });
});
