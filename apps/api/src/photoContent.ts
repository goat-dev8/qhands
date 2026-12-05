import type Database from 'better-sqlite3';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

/**
 * Photo-content checks agent 1722 is paid after (the API runs them before 1716 pays 1722; any failure refuses the payment):
 *  - nonce word: OCR of the frame must read the word issued for this task (tolerant to one or two misread characters). The caption strip the
 *    capture page burns into the bottom of every frame (nonce word, time, task id) is cut off first: the word must be on the paper, not in our own caption.
 *  - duplicate: no other task already used the same bytes or a visually near-identical picture (64-bit difference hash, Hamming distance)
 *  - provenance: not a known sample or stock file of this project, no editing-software marker in the metadata
 * What it cannot prove: that the pixels were taken by that phone at that place (the browser re-encodes the photo, so camera EXIF is not available).
 */
export interface Check { label: string; ok: boolean; detail: string }
export type Ocr = (bytes: Buffer) => Promise<string>;

export const PHASH_MAX_DISTANCE = 8;
const EDITORS = /Adobe Photoshop|Photoshop|GIMP|Lightroom|Snapseed|Canva|Pixelmator|Affinity Photo|Stable Diffusion|Midjourney|DALL.?E|Firefly|Generative/i;

export function decodePixels(bytes: Buffer): { width: number; height: number; data: Uint8Array } | null {
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) { const d = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 512 }); return { width: d.width, height: d.height, data: d.data }; }
    if (bytes[0] === 0x89 && bytes[1] === 0x50) { const p = PNG.sync.read(bytes); return { width: p.width, height: p.height, data: new Uint8Array(p.data) }; }
  } catch { /* undecodable */ }
  return null;
}

/** Height of the caption strip the capture page draws at the bottom of each frame (see web Capture.tsx: max(46, 9% of the height)), plus a 2% margin. */
export function captionBand(height: number): number { return Math.min(height - 8, Math.max(46, Math.round(height * 0.09)) + Math.round(height * 0.02)); }
type Pixels = { width: number; height: number; data: Uint8Array };
/** The picture without the burned-in caption strip: the part where the paper with the nonce word must be. */
export function contentRegion(bytes: Buffer): { pixels: Pixels; png: Buffer } | null {
  const im = decodePixels(bytes); if (!im) return null;
  const h = im.height - captionBand(im.height); if (h < 8 || im.width < 9) return null;
  const pixels = { width: im.width, height: h, data: im.data.subarray(0, im.width * h * 4) };
  const p = new PNG({ width: im.width, height: h }); p.data = Buffer.from(pixels.data);
  return { pixels, png: PNG.sync.write(p) };
}

/** 64-bit difference hash: 9x8 box-averaged luma, bit = left pixel brighter than its right neighbour. */
export function dHash(bytes: Buffer): string | null { return dHashPixels(decodePixels(bytes)); }
export function dHashPixels(im: Pixels | null): string | null {
  if (!im || im.width < 9 || im.height < 8) return null;
  const W = 9, H = 8, g: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor(x * im.width / W), x1 = Math.max(x0 + 1, Math.floor((x + 1) * im.width / W));
    const y0 = Math.floor(y * im.height / H), y1 = Math.max(y0 + 1, Math.floor((y + 1) * im.height / H));
    let s = 0, n = 0;
    for (let yy = y0; yy < y1; yy += Math.max(1, Math.floor((y1 - y0) / 8))) for (let xx = x0; xx < x1; xx += Math.max(1, Math.floor((x1 - x0) / 8))) { const i = (yy * im.width + xx) * 4; s += 0.299 * im.data[i] + 0.587 * im.data[i + 1] + 0.114 * im.data[i + 2]; n++; }
    g.push(s / n);
  }
  let bits = '';
  for (let y = 0; y < H; y++) for (let x = 0; x < 8; x++) bits += g[y * W + x] > g[y * W + x + 1] ? '1' : '0';
  let hex = ''; for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}
export function hamming(a: string, b: string): number {
  let d = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
  return d + Math.abs(a.length - b.length) * 4;
}

function lev(a: string, b: string): number {
  const p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let prev = p[0]; p[0] = i; for (let j = 1; j <= b.length; j++) { const t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return p[b.length];
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The issued word appears in the OCR text, allowing up to 2 misread characters (1 for short words). */
export function nonceInText(word: string, text: string): { found: boolean; distance: number } {
  const w = norm(word), t = norm(text); if (!w) return { found: false, distance: 99 };
  const tol = w.length >= 10 ? 2 : 1; let best = 99;
  for (let len = Math.min(w.length - 1, t.length); len <= Math.min(w.length + 1, t.length); len++) for (let i = 0; len > 0 && i + len <= t.length; i++) { const d = lev(w, t.slice(i, i + len)); if (d < best) best = d; if (best === 0) return { found: true, distance: 0 }; }
  return { found: best <= tol, distance: best };
}

let worker: Promise<any> | null = null; let chain: Promise<unknown> = Promise.resolve();
/** tesseract.js (WASM) with the English model cached under cachePath. One recognition at a time. */
export function tesseractOcr(cachePath: string): Ocr {
  return async bytes => {
    const run = async () => {
      if (!worker) {
        mkdirSync(cachePath, { recursive: true });
        worker = import('tesseract.js').then(m => m.createWorker('eng', 1, { cachePath, logger: () => undefined })).catch(e => { worker = null; throw e; });
      }
      const w = await worker;
      const r = await Promise.race([w.recognize(bytes), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('OCR timed out after 60 s')), 60_000))]);
      return String(r.data.text ?? '');
    };
    const p = chain.then(run, run); chain = p.catch(() => undefined); return p;
  };
}

export function ensureFingerprintTable(db: Database.Database) {
  db.exec('CREATE TABLE IF NOT EXISTS photo_fingerprints (task_id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, dhash TEXT, at TEXT NOT NULL)');
}

/** Hashes of this project's own sample photos: a task photo may not be one of them. */
export function knownSamples(paths: string[]): { sha: Set<string>; dhash: string[] } {
  const sha = new Set<string>(), dh: string[] = [];
  for (const p of paths) if (existsSync(p)) { const b = readFileSync(p); sha.add(createHash('sha256').update(b).digest('hex')); const h = dHash(b); if (h) dh.push(h); }
  return { sha, dhash: dh };
}

export async function checkPhotoContent(o: { db: Database.Database; taskId: string; bytes: Buffer; sha256: string; nonceWord: string | null; ocr: Ocr; samples: { sha: Set<string>; dhash: string[] }; now: string }): Promise<Check[]> {
  ensureFingerprintTable(o.db);
  const out: Check[] = [];
  const region = contentRegion(o.bytes);
  // 1. nonce word in the frame
  if (!o.nonceWord) out.push({ label: 'Photo content: the nonce word is visible in the frame (OCR)', ok: false, detail: 'no nonce word was issued for this task' });
  else {
    try {
      if (!region) throw new Error('the picture could not be decoded');
      const text = await o.ocr(region.png); const r = nonceInText(o.nonceWord, text);
      out.push({ label: 'Photo content: the nonce word is visible in the frame (OCR)', ok: r.found, detail: r.found ? `OCR read the issued word${r.distance ? ` (${r.distance} character${r.distance > 1 ? 's' : ''} off)` : ''} in the picture, above the caption strip` : 'OCR did not find the issued word in the picture (the caption strip the capture page adds is not counted)' });
    } catch (e) { out.push({ label: 'Photo content: the nonce word is visible in the frame (OCR)', ok: false, detail: 'OCR could not run: ' + (e as Error).message.slice(0, 120) }); }
  }
  // 2. duplicates across tasks. The hash is taken without the caption strip (it differs per task and would hide a re-used picture);
  //    fingerprints stored before that ("c:" prefix missing) were taken on the whole frame and are compared with the whole-frame hash.
  const dh = dHash(o.bytes), dhc = region ? dHashPixels(region.pixels) : null;
  const others = o.db.prepare('SELECT task_id, sha256, dhash FROM photo_fingerprints WHERE task_id != ?').all(o.taskId) as { task_id: string; sha256: string; dhash: string | null }[];
  const same = others.find(x => x.sha256 === o.sha256);
  const dist = (stored: string | null) => !stored ? 99 : stored.startsWith('c:') ? (dhc ? hamming(dhc, stored.slice(2)) : 99) : (dh ? hamming(dh, stored) : 99);
  const near = !same && dh ? others.map(x => ({ x, d: dist(x.dhash) })).filter(y => y.d <= PHASH_MAX_DISTANCE).sort((a, b) => a.d - b.d)[0] : undefined;
  out.push({ label: 'Duplicate: no other task used this picture (sha256 and perceptual hash)', ok: !same && !near && !!dh,
    detail: !dh ? 'the picture could not be decoded to compute a perceptual hash' : same ? `identical bytes already used for task ${same.task_id}` : near ? `visually the same picture as task ${near.x.task_id} (hash distance ${near.d} of 64, limit ${PHASH_MAX_DISTANCE})` : `perceptual hash ${dhc ?? dh} is at least ${PHASH_MAX_DISTANCE + 1} bits from every one of ${others.length} earlier photo${others.length === 1 ? '' : 's'}` });
  // 3. provenance
  const sample = o.samples.sha.has(o.sha256) || (dh ? o.samples.dhash.some(h => hamming(dh, h) <= PHASH_MAX_DISTANCE) : false);
  const head = o.bytes.subarray(0, Math.min(o.bytes.length, 262_144)).toString('latin1');
  const ed = EDITORS.exec(head);
  out.push({ label: 'Provenance: not a project sample file and no editing-software marker', ok: !sample && !ed, detail: sample ? 'the picture is one of the sample photos of this project' : ed ? `metadata names editing software (${ed[0]})` : 'not a known sample, and the metadata names no editing or generator software (the browser re-encodes camera photos, so camera EXIF is not available)' });
  if (out.every(c => c.ok)) o.db.prepare('INSERT OR REPLACE INTO photo_fingerprints (task_id, sha256, dhash, at) VALUES (?,?,?,?)').run(o.taskId, o.sha256, dhc ? 'c:' + dhc : dh, o.now);
  return out;
}
