import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import jpeg from 'jpeg-js';
import { createHash } from 'node:crypto';
import { checkPhotoContent, nonceInText, dHash, hamming, knownSamples, captionBand, decodePixels, readersFromEnv, visionReader, VISION_PROMPT, type TextReader } from '../src/photoContent.js';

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
const run = (db: Database.Database, id: string, b: Buffer, ocr: (b: Buffer) => Promise<string> = okOcr, samples = noSamples) => checkPhotoContent({ db, taskId: id, bytes: b, sha256: sha(b), nonceWord: 'amber-falcon-4321', ocr, samples, now: '2026-12-05T00:00:00Z' });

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
    expect(broken[0].ok).toBe(false); expect(broken[0].detail).toContain('unavailable');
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
  it('does not count the caption strip the capture page burns in: the word must be on the paper', async () => {
    // a frame with a bright caption band at the bottom, like the capture page draws it
    const w = 240, h = 400, data = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; const v = y >= h - Math.max(46, Math.round(h * 0.09)) ? 245 : (x * 7 + y * 3) % 200; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; }
    const frame = Buffer.from(jpeg.encode({ width: w, height: h, data }, 92).data);
    // stand-in OCR: "reads" the word only if it is shown the caption strip (the full frame height)
    let seenHeight = 0;
    const captionOnly = async (b: Buffer) => { seenHeight = decodePixels(b)!.height; return seenHeight === h ? 'amber-falcon-4321 2026-12-05T01:00:00Z T-1' : 'a lid and a sheet of paper'; };
    const r = await run(new Database(':memory:'), 'T-1', frame, captionOnly);
    expect(seenHeight).toBe(h - captionBand(h));
    const c = r.find(x => x.label.startsWith('Photo content'))!;
    expect(c.ok).toBe(false); expect(c.detail).toContain('caption strip');
    // with the word really on the paper (OCR of the region above the strip finds it) the check passes
    expect((await run(new Database(':memory:'), 'T-1', frame, async () => 'amber-falcon-4321')).every(x => x.ok)).toBe(true);
  });
  it('compares re-used pictures without the caption strip, and still against fingerprints stored on the whole frame', async () => {
    const db = new Database(':memory:'); const a = img(3);
    expect((await run(db, 'T-1', a)).every(c => c.ok)).toBe(true);
    const row = db.prepare("SELECT dhash FROM photo_fingerprints WHERE task_id='T-1'").get() as { dhash: string };
    expect(row.dhash.startsWith('c:')).toBe(true);
    expect((await run(db, 'T-2', img(3, 55))).find(c => c.label.startsWith('Duplicate'))!.ok).toBe(false);
    const old = new Database(':memory:'); await run(old, 'T-0', img(11));
    old.prepare("UPDATE photo_fingerprints SET dhash = ? WHERE task_id='T-0'").run(dHash(img(6))!);
    expect((await run(old, 'T-5', img(6, 60))).find(c => c.label.startsWith('Duplicate'))!.ok).toBe(false);
  });
  describe('reader chain (vision models first, tesseract last)', () => {
    const frame = img(8);
    const reader = (name: string, f: () => Promise<string>): TextReader => ({ name, read: f });
    const down = (name: string) => reader(name, async () => { throw new Error('HTTP 429'); });
    const chk = async (readers: TextReader[], db = new Database(':memory:')) => (await checkPhotoContent({ db, taskId: 'T-9', bytes: frame, sha256: sha(frame), nonceWord: 'amber-falcon-4321', ocr: okOcr, readers, samples: noSamples, now: '2026-12-05T00:00:00Z' })).find(c => c.label.startsWith('Photo content'))!;
    it('found: the first answering model read the word on the paper, and the detail names the model', async () => {
      const c = await chk([reader('model-a (groq)', async () => 'Amber-Falcon-4321')]);
      expect(c.ok).toBe(true); expect(c.detail).toContain('model-a (groq)');
    });
    it('not found: the model read another word, so the check refuses (the model does not decide)', async () => {
      const c = await chk([reader('model-a', async () => 'juniper-Zebra-2820')]);
      expect(c.ok).toBe(false); expect(c.detail).toContain('juniper-Zebra-2820');
    });
    it('strip only: the word appears only in the caption strip, which no reader is shown', async () => {
      let shownHeight = 0; const r = reader('model-a', async () => ''); r.read = async i => { shownHeight = decodePixels(i.jpeg)!.height; return ''; };
      const c = await chk([r]); expect(c.ok).toBe(false); expect(shownHeight).toBe(180 - captionBand(180));
    });
    it('provider down: falls through to the next reader; all down means unavailable and refused', async () => {
      expect((await chk([down('model-a'), down('model-b'), reader('model-c (openrouter)', async () => 'amber-falcon-4321')])).detail).toContain('model-c (openrouter)');
      const none = await chk([down('model-a'), down('tesseract')]);
      expect(none.ok).toBe(false); expect(none.detail).toContain('unavailable'); expect(none.detail).toContain('model-a: HTTP 429');
    });
    it('builds the chain from the environment: configured providers in order, tesseract last; no key, no link', () => {
      const r = readersFromEnv({ GROQ_API_KEY: 'k', OPENROUTER_API_KEY: 'k', QHANDS_VISION_CHAIN: 'groq:m1,sambanova:m2,openrouter:m3:free' }, okOcr);
      expect(r.map(x => x.name)).toEqual(['m1 (groq)', 'm3:free (openrouter)', 'tesseract (printed text only)']);
      expect(readersFromEnv({}, okOcr).map(x => x.name)).toEqual(['tesseract (printed text only)']);
    });
    it('vision reader sends the cropped picture with the prompt and parses only the transcription', async () => {
      let body: any = null;
      const f = (async (_u: string, init: any) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: 'Sure: {"handwritten": "amber-falcon-4321", "verdict": "PASS"}' } }] }), { status: 200 }); }) as unknown as typeof fetch;
      const v = visionReader({ name: 'm', baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', fetchFn: f });
      expect(await v.read({ png: Buffer.alloc(0), jpeg: Buffer.from('jpg') })).toBe('amber-falcon-4321');
      expect(body.messages[0].content[0].text).toBe(VISION_PROMPT);
      const bad = visionReader({ name: 'm', baseUrl: 'https://x/v1', apiKey: 'k', model: 'm', fetchFn: (async () => new Response('{"error":{"message":"rate"}}', { status: 429 })) as unknown as typeof fetch });
      await expect(bad.read({ png: Buffer.alloc(0), jpeg: Buffer.alloc(0) })).rejects.toThrow('HTTP 429');
    });
  });
});
