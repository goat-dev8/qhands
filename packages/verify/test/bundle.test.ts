import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtinModules } from 'node:module';
import { anchorFromBlockItem, escrowStructureMatches, CUSTODY_DESIGNS } from '../src/chain-read.js';

const root = resolve(import.meta.dirname, '../../..'); const bundle = resolve(root, 'packages/verify/dist/cli.js');

describe('the published bundle is a keyless verifier', () => {
  beforeAll(() => { execFileSync(process.execPath, ['scripts/build-verify.mjs'], { cwd: root, stdio: 'pipe' }); }, 60_000);
  it('contains no seed, key-file, environment-file or database code', () => {
    const t = readFileSync(bundle, 'utf8');
    const forbidden: [string, RegExp][] = [['GOWE', /GOWE/i], ['environment file path', /(^|[\s"'`/])\.env\b/], ['dotenv', /dotenv/i], ['seed', /seed/i], ['mnemonic', /mnemonic/i], ['bip39', /bip39/i], ['private.json', /private\.json/], ['readGoweEnv', /readGoweEnv/], ['D:/route', /D:[\/]+route/i], ['pg', /\bpg\b/]];
    for (const [name, re] of forbidden) expect(re.test(t), `bundle must not contain ${name}`).toBe(false);
    expect(t).not.toContain('@qhands/chain'); expect(statSync(bundle).size).toBeLessThan(200_000);
  });
  it('imports only the declared npm packages', () => {
    const t = readFileSync(bundle, 'utf8'); const pkg = JSON.parse(readFileSync(resolve(root, 'packages/verify/package.json'), 'utf8'));
    const imported = new Set([...t.matchAll(/from "((?:@[\w-]+\/)?[\w-]+)[^"]*"/g)].map(m => m[1]!).filter(n => n !== 'node' && !builtinModules.includes(n)));
    for (const n of imported) expect(Object.keys(pkg.dependencies), n).toContain(n);
    for (const n of ['pg', 'dotenv', '@scure/bip39']) expect(Object.keys(pkg.dependencies)).not.toContain(n);
  });
  it('runs and prints usage without a network call', () => {
    let out = ''; try { execFileSync(process.execPath, [bundle], { stdio: 'pipe' }); } catch (e: any) { out = String(e.stderr); expect(e.status).toBe(2); }
    expect(out).toMatch(/qhands-verify day/);
  });
});

describe('chain-read pure logic', () => {
  const k = (n: number) => String(n).padStart(64, '0');
  const v1 = { keyIndexes: [0, 1, 2, 3], credentialThreshold: 3, accountThreshold: 1, keys: { 0: k(1), 1: k(2), 2: k(3), 3: k(4) } };
  const v2 = { keyIndexes: [0, 1, 2, 3, 4], credentialThreshold: 4, accountThreshold: 1, keys: { 0: k(1), 1: k(2), 2: k(3), 3: k(4), 4: k(5) } };
  const want = { agent: k(1), worker: k(2), verifierA: k(3), verifierB: k(4) };
  it('custody v1 (4 keys, threshold 3) and v2 (5 keys, threshold 4)', () => {
    expect(escrowStructureMatches(v1, want)).toEqual({ custodyVersion: 1, matchesDesign: true });
    expect(escrowStructureMatches(v2, { ...want, workerB: k(5) })).toEqual({ custodyVersion: 2, matchesDesign: true });
    expect(CUSTODY_DESIGNS[2].threshold).toBe(4);
  });
  it('custody v3 (4 keys {worker 0, workerB 1, verifierA 2, verifierB 3}, threshold 4, no agent key)', () => {
    const v3 = { keyIndexes: [0, 1, 2, 3], credentialThreshold: 4, accountThreshold: 1, keys: { 0: k(2), 1: k(5), 2: k(3), 3: k(4) } };
    const want3 = { worker: k(2), workerB: k(5), verifierA: k(3), verifierB: k(4) };
    expect(CUSTODY_DESIGNS[3]).toEqual({ keys: 4, threshold: 4, index: { worker: 0, workerB: 1, verifierA: 2, verifierB: 3 } });
    expect(escrowStructureMatches(v3, want3)).toEqual({ custodyVersion: 3, matchesDesign: true });
    expect(escrowStructureMatches(v3, want3, 3).matchesDesign).toBe(true);
    expect(escrowStructureMatches({ ...v3, credentialThreshold: 3 }, want3).matchesDesign).toBe(false);
    expect(escrowStructureMatches({ ...v3, keys: { ...v3.keys, 1: k(9) } }, want3).matchesDesign).toBe(false);
    expect(escrowStructureMatches({ ...v3, accountThreshold: 2 }, want3).matchesDesign).toBe(false);
    expect(escrowStructureMatches(v3, { ...want3, agent: k(1) }, 3).matchesDesign).toBe(false); // a v3 escrow has no agent key
    expect(escrowStructureMatches(v2, want3).matchesDesign).toBe(false); // a v2 structure is not v3
    expect(escrowStructureMatches(v3, { agent: k(1), worker: k(2), verifierA: k(3), verifierB: k(4), workerB: k(5) }).matchesDesign).toBe(false); // v3 structure checked as v2
  });
  it('rejects a wrong threshold, a wrong key, an extra key, a v1 structure checked as v2 and a missing expected key', () => {
    expect(escrowStructureMatches({ ...v1, credentialThreshold: 2 }, want).matchesDesign).toBe(false);
    expect(escrowStructureMatches(v1, { ...want, verifierB: k(9) }).matchesDesign).toBe(false);
    expect(escrowStructureMatches(v2, want).matchesDesign).toBe(false);
    expect(escrowStructureMatches(v1, { ...want, workerB: k(5) }).matchesDesign).toBe(false);
    expect(escrowStructureMatches(v1, { agent: k(1) }).matchesDesign).toBe(false);
    expect(escrowStructureMatches({ ...v2, accountThreshold: 2 }, { ...want, workerB: k(5) }).matchesDesign).toBe(false);
  });
  it('anchorFromBlockItem reads both the sponsored and the event shape and compares case-insensitively', () => {
    const a = anchorFromBlockItem({ outcome: { blockHash: 'bb', summary: { sender: { address: 'S' }, dataRegistered: { data: { hex: 'ABCD' } } } } }, 'abcd');
    expect(a).toMatchObject({ found: true, matches: true, blockHash: 'bb' });
    expect(anchorFromBlockItem({ outcome: { blockHash: 'b', summary: { events: [{ tag: 'DataRegistered', data: 'ab' }] } } }, 'cd').matches).toBe(false);
    expect(anchorFromBlockItem({ outcome: { blockHash: 'b', summary: {} } }, 'ab').found).toBe(false);
  });
});
