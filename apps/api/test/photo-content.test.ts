import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import jpeg from 'jpeg-js';
import { createHash } from 'node:crypto';
import { checkPhotoContent, nonceInText, dHash, hamming, knownSamples } from '../src/photoContent.js';

function img(seed: number, q = 90, noise = 0): Buffer {
  const w = 240, h = 180, data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; const v = Math.floor(128 + 100 * Math.sin((x + seed * 37) / (40 + seed % 5)) * Math.cos((y * (1 + seed % 3)) / 50));
    data[i] = v + noise; data[i + 1] = (v * 3 + seed * 11) % 256; data[i + 2] = 255 - v; data[i + 3] = 255;
  }
  return Buffer.from(jpeg.encode({ width: w, height: h, data }, q).data);
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const okOcr = async () => 'xx amber-falcon-4321 2026-12-05T01:00:00Z T-1';
const noSamples = { sha: new Set<string>(), dhash: [] as string[] };
const run = (db: Database.Database, id: string, b: Buffer, ocr = okOcr, samples = noSamples) => checkPhotoContent({ db, taskId: id, bytes: b, sha256: sha(b), nonceWord: 'amber-falcon-4321', ocr, samples, now: '2026-12-05T00:00:00Z' });

describe('photo content checks (1722)', () => {
  it('reads the nonce word, tolerating a couple of misread characters, and rejects a missing word', () => {
    expect(nonceInText('amber-falcon-4321', 'AMBER-FALC0N-4321 12:00').found).toBe(true);
    expect(nonceInText('amber-falcon-4321', 'amber falcon 4381').found).toBe(true);
    expect(nonceInText('amber-falcon-4321', 'birch-otter-1000').found).toBe(false);
    expect(nonceInText('amber-falcon-4321', '').found).toBe(false);
  });
  it('perceptual hash survives re-encoding but separates different pictures', () => {
    const a = img(1), a2 = img(1, 60), b = img(7);
    expect(hamming(dHash(a)!, dHash(a2)!)).toBeLessThanOrEqual(8);
    expect(hamming(dHash(a)!, dHash(b)!)).toBeGreaterThan(8);
  });
  it('passes a fresh photo with the word, then refuses the same picture on another task (even re-encoded)', async () => {
    const db = new Database(':memory:'); const a = img(2);
    const first = await run(db, 'T-1', a); expect(first.every(c => c.ok)).toBe(true);
    const again = await run(db, 'T-2', img(2, 55)); const dup = again.find(c => c.label.startsWith('Duplicate'))!;
    expect(dup.ok).toBe(false); expect(dup.detail).toContain('T-1');
    expect((await run(db, 'T-2', a)).find(c => c.label.startsWith('Duplicate'))!.detail).toContain('identical bytes');
    expect((await run(db, 'T-3', img(9))).every(c => c.ok)).toBe(true);
  });
  it('refuses when the word is not in the frame, when OCR cannot run, and for a project sample photo', async () => {
    const db = new Database(':memory:'); const a = img(4);
    expect((await run(db, 'T-1', a, async () => 'a door')).find(c => c.label.startsWith('Photo content'))!.ok).toBe(false);
    const broken = await run(db, 'T-1', a, async () => { throw new Error('no model'); });
    expect(broken[0].ok).toBe(false); expect(broken[0].detail).toContain('OCR could not run');
    const s = { sha: new Set([sha(a)]), dhash: [dHash(a)!] };
    expect((await run(db, 'T-1', a, okOcr, s)).find(c => c.label.startsWith('Provenance'))!.ok).toBe(false);
    expect(knownSamples(['/nonexistent']).sha.size).toBe(0);
    // a failed run records nothing, so an honest retry is not blocked as a duplicate
    expect((await run(db, 'T-2', a)).every(c => c.ok)).toBe(true);
  });
  it('flags editing-software markers in metadata', async () => {
    const db = new Database(':memory:'); const a = img(5);
    const marked = Buffer.concat([a.subarray(0, 2), Buffer.from([0xff, 0xe1, 0x00, 0x1c]), Buffer.from('Software\0Adobe Photoshop 25\0'), a.subarray(2)]);
    expect((await run(db, 'T-1', marked)).find(c => c.label.startsWith('Provenance'))!.ok).toBe(false);
  });
});
