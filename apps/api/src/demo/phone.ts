import type { Hono } from 'hono';
import { z } from 'zod';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { verifyKeySig, EXPLORER_TX } from '@qhands/chain';
import { HandsError } from '../errors.js';
import type { Hands } from '../service.js';
import type { DemoService } from './demo.js';
import { checkPhotoContent, knownSamples, tesseractOcr, readersFromEnv, labelReadersFromEnv, type Ocr, type TextReader } from '../photoContent.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';

/**
 * Phone session: one link for a person on a phone. The phone shares its location once (consent); the hirer agent's driver reads it, posts a
 * wallet-worker task there and assigns it to one worker account. The worker (a wallet in another browser) accepts, then signs a hand-over
 * with its task key over (task, accept transaction, phone session). Only that signed hand-over lets the phone upload the photo, once.
 */
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const eqHex = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const captureDigest = (taskId: string, acceptTx: string, sid: string) => sha(`qhands-capture-grant/v1|${taskId}|${acceptTx}|${sid}`);

interface Row { sid: string; secret_hash: string; created_at: string; lat: number | null; lon: number | null; accuracy: number | null; shared_at: string | null; task_id: string | null; assigned_worker: string | null; grant_sig: string | null; grant_accept_tx: string | null; grant_at: string | null; capture_token: string | null; used_at: string | null; check_json: string | null; photo_sha: string | null }

export interface BindingCheck { label: string; ok: boolean; detail: string }
/** Reads format and pixel size from the bytes (JPEG SOF or PNG IHDR). Null when the bytes are not a decodable image header. */
export function imageInfo(b: Buffer): { format: 'jpeg' | 'png'; width: number; height: number } | null {
  if (b.length > 24 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { format: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!; if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { format: 'jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}
/**
 * What the API can honestly verify about the photo before agent 1722 is paid, on top of 1722's own hash compare:
 * session binding (the bytes are exactly the photo this capture link uploaded), the nonce word and capture time recorded with that proof
 * (issued nonce, captured after it was issued and before submission and deadline), and that the bytes are a real image of a plausible size.
 * Not verifiable here: that the pixels show the place (the agent looks at the photo), EXIF (the browser re-encodes it).
 */
export function verifyPhotoBinding(o: { bytes: Buffer; sha256: string; sessionPhotoSha: string | null; task: { nonceWord: string | null; nonceIssuedAt: string | null; deadline: string; proofMetaJson: string | null; proofSubmittedAt: string | null; proofPlaintextSha256: string | null } }): BindingCheck[] {
  const t = o.task; const out: BindingCheck[] = [];
  out.push({ label: 'Session binding: the photo is the one this capture link uploaded', ok: !!o.sessionPhotoSha && o.sessionPhotoSha === o.sha256 && t.proofPlaintextSha256 === o.sha256, detail: o.sessionPhotoSha ? `sha256 ${o.sha256.slice(0, 12)}… ${o.sessionPhotoSha === o.sha256 ? 'equals' : 'differs from'} the hash recorded at upload` : 'no photo was uploaded through this session yet' });
  let meta: { nonceWord?: string; capturedAt?: string } = {}; try { meta = JSON.parse(t.proofMetaJson ?? '{}'); } catch { /* none */ }
  out.push({ label: 'Nonce word: the proof carries the word issued for this task', ok: !!t.nonceWord && meta.nonceWord === t.nonceWord, detail: meta.nonceWord ? `proof word ${meta.nonceWord === t.nonceWord ? 'matches' : 'does not match'} the issued word` : 'no nonce word in the recorded proof' });
  const cap = Date.parse(meta.capturedAt ?? ''), iss = Date.parse(t.nonceIssuedAt ?? ''), sub = Date.parse(t.proofSubmittedAt ?? ''), dl = Date.parse(t.deadline);
  const fresh = Number.isFinite(cap) && Number.isFinite(iss) && cap >= iss && (!Number.isFinite(sub) || cap <= sub + 60_000) && cap <= dl;
  out.push({ label: 'Freshness: taken after the nonce was issued, before submission and the deadline', ok: fresh, detail: Number.isFinite(cap) ? `captured ${meta.capturedAt}, nonce issued ${t.nonceIssuedAt}` : 'no capture time in the recorded proof' });
  const info = imageInfo(o.bytes);
  out.push({ label: 'Image: a real JPEG or PNG of a plausible size', ok: !!info && info.width >= 160 && info.height >= 120 && o.bytes.length >= 2_000, detail: info ? `${info.format} ${info.width}x${info.height}, ${o.bytes.length} bytes` : 'bytes are not a decodable image header' });
  return out;
}

export function mountPhoneRoutes(app: Hono, h: Hands, demo?: DemoService, opts?: { ocr?: Ocr; readers?: TextReader[] }) {
  h.book.db.exec('CREATE TABLE IF NOT EXISTS phone_sessions (sid TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, created_at TEXT NOT NULL, lat REAL, lon REAL, accuracy REAL, shared_at TEXT, task_id TEXT, assigned_worker TEXT, grant_sig TEXT, grant_accept_tx TEXT, grant_at TEXT, capture_token TEXT, used_at TEXT, check_json TEXT, photo_sha TEXT)');
  const db = h.book.db; const PER_DAY = Number(process.env.QHANDS_PHONE_SESSIONS_DAY ?? 10);
  const row = (sid: string) => db.prepare('SELECT * FROM phone_sessions WHERE sid = ?').get(sid) as Row | undefined;
  const byTask = (taskId: string) => db.prepare('SELECT * FROM phone_sessions WHERE task_id = ?').get(taskId) as Row | undefined;
  const authed = (sid: string, secret: string | undefined): Row => { const r = row(sid); if (!r || !secret || !eqHex(sha(secret), r.secret_hash)) throw new HandsError('unauthorized', 401, 'Unknown phone session or wrong session secret.'); return r; };
  const photos = new Map<string, { bytes: Buffer; at: number }>(); // short-lived, memory only
  const tx = (hash: string) => ({ hash, explorer: EXPLORER_TX(hash) });
  const acceptTxOf = (taskId: string) => h.book.actionsForTask(taskId).find(a => a.kind === 'policy_accept' && a.state !== 'open' && a.resultTx)?.resultTx ?? null;

  h.privatePlace.push(taskId => !!byTask(taskId));
  // a task assigned to one worker account can only be accepted by that account
  h.acceptGuards.push((taskId, account) => { const r = byTask(taskId); if (r?.assigned_worker && r.assigned_worker !== account) throw new HandsError('not_assigned', 403, 'This task is assigned to another worker account.'); });

  app.post('/phone/sessions', async c => {
    const b = z.object({ secretHash: z.string().regex(/^[0-9a-f]{64}$/) }).parse(await c.req.json().catch(() => ({})));
    const day = h.now().toISOString().slice(0, 10);
    const n = (db.prepare('SELECT COUNT(*) AS n FROM phone_sessions WHERE substr(created_at,1,10) = ?').get(day) as { n: number }).n;
    if (n >= PER_DAY) throw new HandsError('rate_limited', 429, `At most ${PER_DAY} phone sessions per UTC day.`);
    const sid = randomBytes(9).toString('hex');
    db.prepare('INSERT INTO phone_sessions (sid, secret_hash, created_at) VALUES (?,?,?)').run(sid, b.secretHash, h.now().toISOString());
    return c.json({ sid }, 201);
  });

  const sessionView = (r: Row) => {
    const t = r.task_id ? h.book.getTask(r.task_id) : undefined;
    const grantReady = !!r.capture_token && !r.used_at;
    return {
      sid: r.sid, locationShared: !!r.shared_at, location: r.shared_at ? { lat: r.lat, lon: r.lon, accuracyM: r.accuracy, at: r.shared_at } : null,
      taskId: r.task_id, assignedWorker: r.assigned_worker, task: t ? h.view(t) : null,
      grantReady, captureToken: grantReady ? r.capture_token : null, nonceWord: grantReady && t ? t.nonceWord : null,
      photoSent: !!r.used_at, photoCheck: r.check_json ? JSON.parse(r.check_json) : null,
    };
  };
  app.get('/phone/sessions/:sid', c => c.json(sessionView(authed(c.req.param('sid'), c.req.header('x-session-secret')))));
  app.post('/phone/sessions/:sid/location', async c => {
    const r = authed(c.req.param('sid'), c.req.header('x-session-secret'));
    if (r.shared_at) throw new HandsError('already_shared', 409, 'This session already has a location. It is asked for once.');
    const b = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(100000) }).parse(await c.req.json().catch(() => ({})));
    db.prepare('UPDATE phone_sessions SET lat = ?, lon = ?, accuracy = ?, shared_at = ? WHERE sid = ?').run(b.lat, b.lon, b.accuracyM, h.now().toISOString(), r.sid);
    return c.json(sessionView(row(r.sid)!));
  });
  app.post('/phone/sessions/:sid/task', async c => {
    const r = authed(c.req.param('sid'), c.req.header('x-session-secret'));
    if (r.task_id) throw new HandsError('already_posted', 409, 'A task is already bound to this session.');
    const b = z.object({ taskId: z.string(), assignedWorker: z.string().length(50) }).parse(await c.req.json().catch(() => ({})));
    const t = h.book.getTask(b.taskId); if (!t) throw new HandsError('task_not_found', 404, 'No such task.');
    if (r.lat === null || Math.abs(t.lat - r.lat) > 1e-4 || Math.abs(t.lon - r.lon!) > 1e-4) throw new HandsError('place_mismatch', 422, 'The task is not at the location this phone shared.');
    db.prepare('UPDATE phone_sessions SET task_id = ?, assigned_worker = ? WHERE sid = ?').run(b.taskId, b.assignedWorker, r.sid);
    return c.json(sessionView(row(r.sid)!));
  });

  // public: what a proof page shows about how the photo was taken
  app.get('/tasks/:id/capture-info', c => {
    const id = c.req.param('id'); const r = byTask(id);
    const pc = (() => { try { return db.prepare('SELECT rec_json FROM photo_checks WHERE task_id = ?').get(id) as { rec_json: string } | undefined; } catch { return undefined; } })();
    const fmtCheck = (j: string) => { const x = JSON.parse(j); return { ...x, tx: x.tx ? tx(x.tx) : null }; };
    if (!r) return c.json({ phoneSession: false, photoCheck: pc ? fmtCheck(pc.rec_json) : null });
    const latest = r.check_json ? JSON.parse(r.check_json) : null;
    const check = (latest?.status === 'refused' ? latest : pc ? JSON.parse(pc.rec_json) : latest) as { tx?: string; match?: boolean; attestationOk?: boolean; payTo?: string; amountMicro?: string; sha256?: string; status?: string; reason?: string } | null;
    return c.json({
      phoneSession: true, sessionId: r.sid, assignedWorker: r.assigned_worker, locationSharedBy: 'the phone that opened the session link, with its consent', locationSharedAt: r.shared_at,
      acceptTx: acceptTxOf(id) ? tx(acceptTxOf(id)!) : null,
      handOver: r.grant_at ? { at: r.grant_at, acceptTx: r.grant_accept_tx ? tx(r.grant_accept_tx) : null, workerPublicKey: h.book.getTask(id)?.workerPublicKey ?? null, signature: r.grant_sig, digest: captureDigest(id, r.grant_accept_tx ?? '', r.sid) } : null,
      photo: r.used_at ? { takenAt: r.used_at, device: 'a separate device (the phone), through a one-time capture link bound to the worker\'s signed hand-over', plaintextSha256: r.photo_sha } : null,
      photoCheck: check ? { ...check, tx: check.tx ? tx(check.tx) : null } : null,
    });
  });

  // the worker (wallet browser) hands the photo step to the phone: signs (task, accept tx, session) with its task key
  app.post('/tasks/:id/capture-grant', async c => {
    const id = c.req.param('id'); h.authWorker(id, c.req.header('x-worker-key'));
    const r = byTask(id); if (!r) throw new HandsError('no_phone_session', 404, 'No phone session is bound to this task.');
    const t = h.book.getTask(id)!;
    if (t.status !== 'escrow_funded') throw new HandsError('wrong_state', 409, `The task is ${t.status}. The hand-over is possible once the wage is locked (escrow_funded).`);
    const acceptTx = acceptTxOf(id); if (!acceptTx) throw new HandsError('no_accept_tx', 409, 'The worker\'s accept transaction is not on chain yet.');
    const b = z.object({ signature: z.string().regex(/^[0-9a-f]{128}$/) }).parse(await c.req.json().catch(() => ({})));
    if (!t.workerPublicKey || !verifyKeySig(captureDigest(id, acceptTx, r.sid), b.signature, t.workerPublicKey)) throw new HandsError('bad_signature', 403, 'The hand-over is not signed by this task\'s worker key.');
    if (r.used_at) throw new HandsError('already_used', 409, 'The capture link was already used.');
    const token = randomBytes(24).toString('hex');
    db.prepare('UPDATE phone_sessions SET grant_sig = ?, grant_accept_tx = ?, grant_at = ?, capture_token = ? WHERE sid = ?').run(b.signature, acceptTx, h.now().toISOString(), token, r.sid);
    return c.json({ ok: true, digest: captureDigest(id, acceptTx, r.sid) });
  });
  // the phone uploads the sealed photo, once, with the capture token only the signed hand-over created
  app.post('/tasks/:id/proof-capture', async c => {
    const id = c.req.param('id'); const r = byTask(id); const tok = c.req.header('x-capture-token');
    if (!r || !r.capture_token || !tok || !eqHex(tok, r.capture_token)) throw new HandsError('unauthorized', 401, 'Missing or wrong capture token. The worker must hand the photo step to the phone first.');
    if (r.used_at) throw new HandsError('already_used', 409, 'This capture link was used once already.');
    const body = await c.req.json().catch(() => ({}));
    const out = await h.submitProof(id, undefined, body, true);
    db.prepare('UPDATE phone_sessions SET used_at = ?, photo_sha = ? WHERE sid = ?').run(h.now().toISOString(), out.task.proof?.plaintextSha256 ?? null, r.sid);
    return c.json(out, 201);
  });

  const ocrFn: Ocr = opts?.ocr ?? tesseractOcr(process.env.OCR_CACHE_DIR ?? '/tmp/qhands-ocr');
  let samples: ReturnType<typeof knownSamples> | null = null;
  const root = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
  const sampleHashes = () => (samples ??= knownSamples([resolve(root, 'fixtures/proof-photo.png'), resolve(root, 'apps/web/public/demo/proof-photo.png')]));
  // warm-up: loads the OCR model (first recognition downloads and compiles it) so the first real photo check does not wait; reads one project sample, returns the time taken
  app.get('/ocr/warm', async c => {
    const t0 = Date.now(); const file = resolve(root, 'fixtures/proof-photo.png');
    if (!existsSync(file)) return c.json({ ok: false, reason: 'sample missing' }, 503);
    try { const text = await ocrFn(readFileSync(file)); return c.json({ ok: true, ms: Date.now() - t0, chars: text.length }); }
    catch (e) { return c.json({ ok: false, ms: Date.now() - t0, reason: (e as Error).message.slice(0, 160) }, 503); }
  });
  // 1722 photo check: the driver (agent side) decrypts the photo, shows it here briefly, 1716 pays 1722 over x402, the photo is deleted
  app.post('/phone/sessions/:sid/photo-check', async c => {
    const r = authed(c.req.param('sid'), c.req.header('x-session-secret')); if (!r.task_id) throw new HandsError('no_task', 409, 'No task yet.');
    if (!demo) throw new HandsError('demo_off', 501, 'No paying agent on this server.');
    const b = z.object({ photoB64: z.string().max(8_000_000) }).parse(await c.req.json().catch(() => ({})));
    const bytes = Buffer.from(b.photoB64, 'base64'); const hash = createHash('sha256').update(bytes).digest('hex');
    for (const [k, v] of photos) if (Date.now() - v.at > 15 * 60_000) photos.delete(k);
    const binding = verifyPhotoBinding({ bytes, sha256: hash, sessionPhotoSha: r.photo_sha ?? null, task: h.taskRow(r.task_id) });
    // content checks (OCR of the nonce word, perceptual-hash duplicates across tasks, provenance) run only when the cheap binding checks passed; any failure refuses the payment
    if (binding.every(x => x.ok)) binding.push(...await checkPhotoContent({ db, taskId: r.task_id, bytes, sha256: hash, nonceWord: h.taskRow(r.task_id).nonceWord, ocr: ocrFn, readers: opts?.readers ?? readersFromEnv(process.env, ocrFn), labelReaders: labelReadersFromEnv(process.env), samples: sampleHashes(), now: h.now().toISOString() }));
    if (!binding.every(x => x.ok)) {
      // the latest check is what the phone and the proof page show; an earlier paid check stays in its own record (its x402 payment happened)
      const prev = r.check_json ? JSON.parse(r.check_json) : null;
      db.prepare('UPDATE phone_sessions SET check_json = ? WHERE sid = ?').run(JSON.stringify({ status: 'refused', binding, sha256: hash, at: h.now().toISOString(), chainTxSent: false, ...(prev?.status === 'paid' ? { earlierPaidCheck: { tx: prev.tx, at: prev.at } } : {}) }), r.sid);
      throw new HandsError('photo_binding_failed', 409, `Agent 1722 was not paid: ${binding.filter(x => !x.ok).map(x => x.label).join('; ')}.`, { binding, chainTxSent: false });
    }
    photos.set(r.sid, { bytes, at: Date.now() });
    try {
      const url = `${process.env.PUBLIC_API_URL ?? 'https://qhands-api.onrender.com'}/phone/photo/${r.sid}.jpg`;
      const res = await demo.runProofCheck({ url, sha256: hash, taskId: r.task_id });
      const rec = res.status === 'paid' ? { status: 'paid', binding, tx: res.tx, match: res.match, attestationOk: res.attestationOk, payTo: res.payTo, amountMicro: res.amountMicro, sha256: hash, at: h.now().toISOString() } : { status: 'unavailable', reason: res.reason, sha256: hash, at: h.now().toISOString() };
      db.prepare('UPDATE phone_sessions SET check_json = ? WHERE sid = ?').run(JSON.stringify(rec), r.sid);
      if (rec.status === 'paid') db.prepare('INSERT OR REPLACE INTO photo_checks (task_id, rec_json) VALUES (?,?)').run(r.task_id, JSON.stringify({ ...rec, photo: 'the phone photo of this task (shown to agent 1722 only for the check, then deleted)' }));
      return c.json(rec);
    } finally { photos.delete(r.sid); }
  });
  app.get('/phone/photo/:file', c => {
    const sid = c.req.param('file').replace(/\.jpg$/, ''); const p = photos.get(sid);
    if (!p) throw new HandsError('gone', 404, 'No photo here (it is only shown while agent 1722 checks its hash).');
    return new Response(new Uint8Array(p.bytes), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
  });
}
