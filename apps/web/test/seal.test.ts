import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateKemKeypair } from '@qhands/receipt';
import { sealPhoto, openPhoto, toHex, loadOrCreateWorkerKey, loadOrCreateWorkerKeyB, signDigest, verifyDigestSig } from '../src/lib/crypto';

afterEach(() => vi.unstubAllGlobals());
describe('seal in the browser', () => {
  const photo = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) % 251);
  it('round-trips without Node Buffer (browser-compatible package)', () => {
    vi.stubGlobal('Buffer', undefined);
    const kem = generateKemKeypair();
    const sealed = sealPhoto(photo, toHex(kem.publicKey), 'T-1');
    expect(sealed.suite).toBe('ml_kem768_x25519+aes-256-gcm'); expect(sealed.ciphertext).not.toContain(toHex(photo.slice(0, 16)));
    expect(openPhoto(sealed, toHex(kem.secretKey), 'T-1')).toEqual(photo);
  });
  it('refuses a wrong task context, a wrong key and a tampered ciphertext', () => {
    const kem = generateKemKeypair(); const other = generateKemKeypair();
    const sealed = sealPhoto(photo, toHex(kem.publicKey), 'T-1');
    expect(() => openPhoto(sealed, toHex(kem.secretKey), 'T-2')).toThrow();
    expect(() => openPhoto(sealed, toHex(other.secretKey), 'T-1')).toThrow();
    expect(() => openPhoto({ ...sealed, ciphertext: sealed.ciphertext.slice(0, -2) + (sealed.ciphertext.endsWith('00') ? '01' : '00') }, toHex(kem.secretKey), 'T-1')).toThrow();
  });
  it('worker key is created once, persisted, and signs digests verifiably', () => {
    const store = new Map<string, string>(); const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const a = loadOrCreateWorkerKey('T-1', s), b = loadOrCreateWorkerKey('T-1', s); expect(a).toEqual(b);
    const d = 'ab'.repeat(32); const sig = signDigest(d, a.secret);
    expect(verifyDigestSig(d, sig, a.pub)).toBe(true); expect(verifyDigestSig('cd'.repeat(32), sig, a.pub)).toBe(false);
  });
  it('fresh keys per task (both worker keys): different tasks never share a key; an old task keeps the legacy key only when asked', () => {
    const store = new Map<string, string>(); const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const a1 = loadOrCreateWorkerKey('T-1', s), a2 = loadOrCreateWorkerKey('T-2', s), b1 = loadOrCreateWorkerKeyB('T-1', s), b2 = loadOrCreateWorkerKeyB('T-2', s);
    expect(new Set([a1.pub, a2.pub, b1.pub, b2.pub]).size).toBe(4);
    expect(loadOrCreateWorkerKey('T-1', s)).toEqual(a1); expect(loadOrCreateWorkerKeyB('T-2', s)).toEqual(b2);
    const old = new Map<string, string>(); const o = { getItem: (k: string) => old.get(k) ?? null, setItem: (k: string, v: string) => void old.set(k, v) };
    const legacy = { secret: 'a'.repeat(64), pub: 'b'.repeat(64) }; old.set('hands.worker.key', JSON.stringify(legacy));
    expect(loadOrCreateWorkerKey('T-9', o)).not.toEqual(legacy); // accepting a new task: fresh key
    expect(loadOrCreateWorkerKey('T-8', o, true)).toEqual(legacy); // an earlier task signs with the key it was accepted with
  });
});
