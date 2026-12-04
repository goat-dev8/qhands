import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Sql } from './sql.js';

/**
 * Keeps a service's state files in Postgres, so a free-tier host that sleeps or redeploys loses nothing.
 * Each named file is stored AES-256-GCM encrypted (key from the environment, name as AAD), only when its content changed.
 * Files are restored to disk before the service opens them. SQLite databases are written through a `provider` that returns a consistent snapshot.
 * Honest scope: this is a snapshot store for ONE running instance, flushed within seconds of a change and on shutdown, not a multi-writer database.
 */
export class StateSync {
  private lastSha = new Map<string, string>();
  private timer?: ReturnType<typeof setInterval>;
  private pending?: ReturnType<typeof setTimeout>;
  private flushing: Promise<number> = Promise.resolve(0);
  readonly providers = new Map<string, () => Buffer | undefined>();
  /** called with the names of the files written (never their content) */
  onFlush?: (names: string[]) => void;

  constructor(private sql: Sql, private ns: string, private kek: Buffer, private dir: string, private files: string[]) {
    if (kek.length !== 32) throw new Error('STATE_KEK must be 32 bytes (64 hex characters)');
  }

  async init() {
    await this.sql.query(`CREATE TABLE IF NOT EXISTS qh_state (ns TEXT NOT NULL, name TEXT NOT NULL, data BYTEA NOT NULL, sha TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (ns, name))`);
  }

  private seal(name: string, plain: Buffer): Buffer {
    const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', this.kek, iv); c.setAAD(Buffer.from(`${this.ns}|${name}`));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), ct]);
  }
  private open(name: string, blob: Buffer): Buffer {
    const d = createDecipheriv('aes-256-gcm', this.kek, blob.subarray(0, 12)); d.setAAD(Buffer.from(`${this.ns}|${name}`)); d.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
  }

  /** Writes every stored file to the data directory. Call before the service opens its files. Returns the names restored. */
  async restore(): Promise<string[]> {
    mkdirSync(this.dir, { recursive: true });
    const rows = (await this.sql.query<{ name: string; data: Buffer; sha: string }>('SELECT name, data, sha FROM qh_state WHERE ns = $1', [this.ns])).rows;
    const done: string[] = [];
    for (const r of rows) {
      if (!this.files.includes(r.name)) continue;
      const plain = this.open(r.name, Buffer.from(r.data));
      const target = resolve(this.dir, r.name);
      mkdirSync(dirname(target), { recursive: true });
      for (const ext of ['-wal', '-shm']) rmSync(target + ext, { force: true });
      const tmp = target + '.restore'; writeFileSync(tmp, plain); renameSync(tmp, target);
      this.lastSha.set(r.name, r.sha); done.push(r.name);
    }
    return done;
  }

  /** Stores the files whose content changed. Safe to call often; concurrent calls are serialised. */
  flush(): Promise<number> {
    this.flushing = this.flushing.catch(() => 0).then(() => this.flushNow());
    return this.flushing;
  }
  private async flushNow(): Promise<number> {
    const written: string[] = [];
    for (const name of this.files) {
      const prov = this.providers.get(name);
      let plain: Buffer | undefined;
      try { plain = prov ? prov() : (existsSync(resolve(this.dir, name)) ? readFileSync(resolve(this.dir, name)) : undefined); } catch { plain = undefined; }
      if (!plain) continue;
      const sha = createHash('sha256').update(plain).digest('hex');
      if (this.lastSha.get(name) === sha) continue;
      await this.sql.query('INSERT INTO qh_state (ns, name, data, sha, updated_at) VALUES ($1,$2,$3,$4,now()) ON CONFLICT (ns, name) DO UPDATE SET data = EXCLUDED.data, sha = EXCLUDED.sha, updated_at = now()', [this.ns, name, this.seal(name, plain), sha]);
      this.lastSha.set(name, sha); written.push(name);
    }
    if (written.length) this.onFlush?.(written);
    return written.length;
  }

  /** Flush soon (debounced) after a change, and every `everyMs` regardless. */
  start(everyMs = 15_000) {
    this.timer = setInterval(() => { this.flush().catch(() => undefined); }, everyMs); this.timer.unref?.();
  }
  schedule(afterMs = 800) {
    if (this.pending) return;
    this.pending = setTimeout(() => { this.pending = undefined; this.flush().catch(() => undefined); }, afterMs); this.pending.unref?.();
  }
  async stop() { if (this.timer) clearInterval(this.timer); if (this.pending) clearTimeout(this.pending); await this.flush(); }
}
