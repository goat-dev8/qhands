import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateKemKeypair } from '@qhands/receipt';
import { sealPhoto, openPhoto, toHex, loadOrCreateWorkerKey, signDigest, verifyDigestSig } from '../src/lib/crypto';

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
    const a = loadOrCreateWorkerKey(s), b = loadOrCreateWorkerKey(s); expect(a).toEqual(b);
    const d = 'ab'.repeat(32); const sig = signDigest(d, a.secret);
    expect(verifyDigestSig(d, sig, a.pub)).toBe(true); expect(verifyDigestSig('cd'.repeat(32), sig, a.pub)).toBe(false);
  });
});
