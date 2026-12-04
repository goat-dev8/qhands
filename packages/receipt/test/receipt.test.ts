import { describe, it, expect } from 'vitest';
import { canonicalize, canonicalBytes, generateHybridKeys, hybridSign, hybridVerify, hybridVerifyDetailed, envelopeHash,
  generateKemKeypair, sealProof, openProof, pqKeyHash, sha256hex } from '../src/index.js';
import { randomBytes } from 'node:crypto';

const receipt = { v: 1, task: 'T-1', amount: '1.50', asset: 'EUDemo', worker: '39Hk', agent: { token: '7001', nested: { z: 1, a: [3, 2, { y: 1, b: 2 }] } }, verdict: 'accepted' };

describe('canonical JSON', () => {
  it('sorts keys at every depth and has no whitespace', () => {
    expect(canonicalize({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
  });
  it('is stable under key insertion order', () => {
    const a = { x: 1, y: { q: 1, p: 2 } }; const b = { y: { p: 2, q: 1 }, x: 1 };
    expect(canonicalize(a)).toBe(canonicalize(b));
  });
  it('keeps array order', () => { expect(canonicalize([3, 1, 2])).toBe('[3,1,2]'); });
  it('encodes UTF-8', () => { expect(Buffer.from(canonicalBytes({ k: 'é€' })).toString('utf8')).toBe('{"k":"é€"}'); });
  it('rejects bigint, undefined and NaN', () => {
    expect(() => canonicalize({ a: 1n })).toThrow();
    expect(() => canonicalize({ a: undefined })).toThrow();
    expect(() => canonicalize({ a: NaN })).toThrow();
  });
  it('round trips through JSON parse', () => { expect(JSON.parse(canonicalize(receipt))).toEqual(receipt); });
  it('golden vector', () => {
    expect(sha256hex(canonicalBytes({ b: [1, 2], a: 'x' }))).toBe(sha256hex('{"a":"x","b":[1,2]}'));
  });
});

describe('hybrid receipt', () => {
  const keys = generateHybridKeys();
  const env = hybridSign(receipt, keys);
  const flip = (hex: string, i: number) => hex.slice(0, i) + (hex[i] === '0' ? '1' : '0') + hex.slice(i + 1);
  const clone = () => JSON.parse(JSON.stringify(env));

  it('verifies a valid receipt', () => { expect(hybridVerify(env)).toBe(true); });
  it('both signatures are present and individually valid', () => {
    const d = hybridVerifyDetailed(env); expect(d).toMatchObject({ ok: true, ed25519: true, mldsa65: true });
  });
  it('rejects a tampered amount', () => { const t = clone(); t.receipt.amount = '150.00'; const d = hybridVerifyDetailed(t); expect(d.ok).toBe(false); expect(d.ed25519).toBe(false); expect(d.mldsa65).toBe(false); });
  it('rejects a flipped Ed25519 signature bit even if ML-DSA is fine', () => { const t = clone(); t.ed25519.sig = flip(t.ed25519.sig, 10); const d = hybridVerifyDetailed(t); expect(d).toMatchObject({ ok: false, ed25519: false, mldsa65: true }); });
  it('rejects a flipped ML-DSA signature bit even if Ed25519 is fine', () => { const t = clone(); t.mldsa65.sig = flip(t.mldsa65.sig, 20); const d = hybridVerifyDetailed(t); expect(d).toMatchObject({ ok: false, ed25519: true, mldsa65: false }); });
  it('rejects a swapped ML-DSA public key hash field', () => { const t = clone(); t.mldsa65.pk_sha256 = '0'.repeat(64); expect(hybridVerify(t)).toBe(false); });
  it('rejects a different signer when a key is pinned', () => {
    const other = generateHybridKeys();
    expect(hybridVerify(env, { ed25519Pk: Buffer.from(other.ed25519.publicKey).toString('hex') })).toBe(false);
    expect(hybridVerify(env, { mldsa65PkSha256: pqKeyHash(keys.mldsa65.publicKey) })).toBe(true);
  });
  it('a mixed-key envelope is only caught by pinning the expected keys (verifiers MUST pin)', () => {
    const other = generateHybridKeys(); const e2 = hybridSign(receipt, other);
    const mixed = clone(); mixed.mldsa65 = e2.mldsa65; // Ed25519 from keys, ML-DSA from other
    expect(hybridVerify(mixed)).toBe(true); // self-consistent, so unpinned verification cannot tell
    expect(hybridVerify(mixed, { ed25519Pk: Buffer.from(keys.ed25519.publicKey).toString('hex'), mldsa65PkSha256: pqKeyHash(keys.mldsa65.publicKey) })).toBe(false);
  });
  it('never throws on garbage', () => {
    expect(hybridVerify({ receipt, ed25519: { pk: 'zz', sig: '' }, mldsa65: { pk: '', pk_sha256: '', sig: '' }, alg: ['Ed25519', 'ML-DSA-65'] })).toBe(false);
    expect(hybridVerify({} as never)).toBe(false);
  });
  it('envelope hash changes with any field', () => {
    const t = clone(); t.receipt.verdict = 'rejected'; expect(envelopeHash(t)).not.toBe(envelopeHash(env));
    expect(envelopeHash(env)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('seal / open', () => {
  const kp = generateKemKeypair();
  const photo = new Uint8Array(randomBytes(200 * 1024));
  it('round trips 200 KB', () => {
    const s = sealProof(photo, kp.publicKey, 'task-1');
    expect(Buffer.compare(Buffer.from(openProof(s, kp.secretKey, 'task-1')), Buffer.from(photo))).toBe(0);
    expect(s.plaintextSha256).toBe(sha256hex(photo));
    expect(s.ciphertextSha256).toBe(sha256hex(Buffer.from(s.ciphertext, 'hex')));
    expect(s.kemCiphertext.length / 2).toBe(1120);
    expect(s.nonce.length / 2).toBe(12);
  });
  it('fails with the wrong key', () => { const s = sealProof(photo, kp.publicKey); expect(() => openProof(s, generateKemKeypair().secretKey)).toThrow(); });
  it('fails on a tampered ciphertext', () => {
    const s = sealProof(photo.slice(0, 1000), kp.publicKey);
    const t = { ...s, ciphertext: s.ciphertext.slice(0, 40) + (s.ciphertext[40] === '0' ? '1' : '0') + s.ciphertext.slice(41) };
    expect(() => openProof(t, kp.secretKey)).toThrow();
  });
  it('fails on tampered ciphertext even when its recorded hash is fixed up (GCM tag)', () => {
    const s = sealProof(photo.slice(0, 1000), kp.publicKey);
    const ct = s.ciphertext.slice(0, 40) + (s.ciphertext[40] === '0' ? '1' : '0') + s.ciphertext.slice(41);
    const t = { ...s, ciphertext: ct, ciphertextSha256: sha256hex(Buffer.from(ct, 'hex')) };
    expect(() => openProof(t, kp.secretKey)).toThrow();
  });
  it('fails on a tampered KEM ciphertext', () => {
    const s = sealProof(photo.slice(0, 100), kp.publicKey);
    const t = { ...s, kemCiphertext: s.kemCiphertext.slice(0, 10) + (s.kemCiphertext[10] === '0' ? '1' : '0') + s.kemCiphertext.slice(11) };
    expect(() => openProof(t, kp.secretKey)).toThrow();
  });
  it('fails when moved to another task context', () => { const s = sealProof(photo.slice(0, 100), kp.publicKey, 'task-1'); expect(() => openProof(s, kp.secretKey, 'task-2')).toThrow(); });
  it('uses a fresh nonce and KEM ciphertext each time', () => { const a = sealProof(photo.slice(0, 10), kp.publicKey), b = sealProof(photo.slice(0, 10), kp.publicKey); expect(a.nonce).not.toBe(b.nonce); expect(a.ciphertext).not.toBe(b.ciphertext); });
});

describe('pqKeyHash', () => {
  it('is 64 hex chars, a UTF-8 value far below 512 bytes', () => {
    const h = pqKeyHash(generateHybridKeys().mldsa65.publicKey);
    expect(h).toMatch(/^[0-9a-f]{64}$/); expect(Buffer.byteLength(h)).toBeLessThan(512);
  });
  it('is deterministic and key specific', () => {
    const k = generateHybridKeys().mldsa65.publicKey; expect(pqKeyHash(k)).toBe(pqKeyHash(k)); expect(pqKeyHash(k)).not.toBe(pqKeyHash(generateHybridKeys().mldsa65.publicKey));
  });
});

import { ReceiptSchema, receiptSha256, type Receipt } from '../src/index.js';
describe('Receipt schema', () => {
  const h = (c: string) => c.repeat(64);
  const keys = generateHybridKeys();
  const r: Receipt = { v: 1, type: 'hands-receipt', network: 'concordium-testnet', taskId: 'T1', agentToken: '7001', agentAccount: 'a', workerAccount: 'w', escrowAccount: 'e', asset: 'EUDemo', amountMicro: '1500000', decimals: 6,
    nonceWord: 'amber-fox-12', proofPlaintextSha256: h('a'), proofCiphertextSha256: h('b'), fundTx: h('c'), releaseTx: h('d'), releaseKeyIndexes: [1, 2, 3], verdict: 'approved', decidedAt: '2026-12-03T12:00:00.000Z', signerPqKeyHash: pqKeyHash(keys.mldsa65.publicKey) };
  it('accepts a well-formed receipt and hashes it stably', () => { expect(ReceiptSchema.parse(r)).toEqual(r); expect(receiptSha256(r)).toBe(receiptSha256(JSON.parse(JSON.stringify(r)))); });
  it('rejects floats and wrong asset', () => { expect(() => ReceiptSchema.parse({ ...r, amountMicro: '1.5' })).toThrow(); expect(() => ReceiptSchema.parse({ ...r, asset: 'CCD' })).toThrow(); });
  it('rejects a release signed by fewer than 3 keys', () => { expect(() => ReceiptSchema.parse({ ...r, releaseKeyIndexes: [1, 2] })).toThrow(); });
  it('signs and verifies through the hybrid envelope', () => { const env = hybridSign(r, keys); expect(hybridVerify(env, { mldsa65PkSha256: r.signerPqKeyHash })).toBe(true); });
});
