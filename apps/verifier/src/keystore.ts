import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { newEdKey, publicKeyOf, type EdKey } from '@qhands/chain';

/** Derives an Ed25519 key from a root signing key (hex) and a task id: HMAC-SHA256(root, label|taskId). */
export function deriveTaskKey(rootHex: string, taskId: string, which: 'a' | 'b'): EdKey {
  const sk = createHmac('sha256', Buffer.from(rootHex, 'hex')).update(`qhands-verifier-${which}|${taskId}`).digest('hex');
  return { signingKey: sk, publicKey: publicKeyOf(sk) };
}
/** Which of the two escrow keys this store holds: 'ab' (local development, tests), 'a' (verifier A service) or 'b' (verifier B service). */
export type KeyRoles = 'ab' | 'a' | 'b';
/** A store that holds one role returns the key of THAT role only; the other field does not exist at runtime (the core never reads it). */
export interface TaskKeys { a: EdKey; b: EdKey }
interface Entry { iv: string; tag: string; ct: string }
interface FileShape { v: 1; keys: Record<string, Entry>; decided: Record<string, 'release' | 'refund'>; usedV1?: Record<string, number> }

/** Parses VERIFIER_KEK: 64 hex chars (32 bytes). Anything else is refused so a weak key can never be used silently. */
export function parseKek(v: string | undefined): Buffer {
  if (!v || !/^[0-9a-fA-F]{64}$/.test(v)) throw new Error('VERIFIER_KEK must be 64 hex characters (32 bytes). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  return Buffer.from(v, 'hex');
}

/**
 * Per-task verifier keys, encrypted at rest with AES-256-GCM. Each entry is bound to its task id as AAD, so entries cannot be swapped.
 * The key-encryption key (KEK) comes from the environment and is never written anywhere or logged.
 * Also records the first decision per task (release or refund) so the verifier never signs both directions for one escrow.
 */
export class KeyStore {
  private data: FileShape = { v: 1, keys: {}, decided: {} };
  readonly roles: KeyRoles;
  /** deterministic: nothing is stored or persisted, every key is re-derived from the root key on demand (verifier B has no database and no key file). */
  private deterministic: boolean;
  /** `derive` makes the per-task keys a deterministic function of a seed-held secret (QHands: the verifierKeyA/B roles of the gowe seed). Default: random keys. */
  constructor(private kek: Buffer, private file?: string, private derive?: (taskId: string, which: 'a' | 'b') => EdKey, o: { roles?: KeyRoles; deterministic?: boolean } = {}) {
    if (kek.length !== 32) throw new Error('KEK must be 32 bytes');
    this.roles = o.roles ?? 'ab'; this.deterministic = !!o.deterministic;
    if (this.deterministic && !derive) throw new Error('a deterministic key store needs a derive function');
    if (file && existsSync(file)) this.data = JSON.parse(readFileSync(file, 'utf8')) as FileShape;
    if (this.roles !== 'ab') this.scrub();
  }
  private holds(w: 'a' | 'b') { return this.roles === 'ab' || this.roles === w; }
  /** A single-role store never keeps the other role's private key: entries written when one service held both keys are rewritten without it. */
  private scrub() {
    let changed = false;
    for (const [taskId, e] of Object.entries(this.data.keys)) {
      const k = JSON.parse(this.open(taskId, e)) as Partial<TaskKeys>;
      const other = this.roles === 'a' ? 'b' : 'a';
      if (other in k) { delete k[other]; this.data.keys[taskId] = this.seal(taskId, JSON.stringify(k)); changed = true; }
    }
    if (changed) this.persist();
  }
  private mint(taskId: string): Partial<TaskKeys> {
    return { ...(this.holds('a') ? { a: this.derive?.(taskId, 'a') ?? newEdKey() } : {}), ...(this.holds('b') ? { b: this.derive?.(taskId, 'b') ?? newEdKey() } : {}) };
  }
  private persist() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify(this.data)); renameSync(tmp, this.file);
  }
  private seal(taskId: string, plain: string): Entry {
    const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', this.kek, iv); c.setAAD(Buffer.from(taskId));
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return { iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), ct: ct.toString('hex') };
  }
  private open(taskId: string, e: Entry): string {
    const d = createDecipheriv('aes-256-gcm', this.kek, Buffer.from(e.iv, 'hex')); d.setAAD(Buffer.from(taskId)); d.setAuthTag(Buffer.from(e.tag, 'hex'));
    return Buffer.concat([d.update(Buffer.from(e.ct, 'hex')), d.final()]).toString('utf8');
  }
  has(taskId: string) { return this.deterministic || !!this.data.keys[taskId]; }
  /** Returns the keys of a task, creating them on first use. */
  getOrCreate(taskId: string): TaskKeys {
    if (this.deterministic) return this.mint(taskId) as TaskKeys;
    const e = this.data.keys[taskId];
    if (e) return JSON.parse(this.open(taskId, e)) as TaskKeys;
    const k = this.mint(taskId) as TaskKeys;
    this.data.keys[taskId] = this.seal(taskId, JSON.stringify(k)); this.persist();
    return k;
  }
  /** A purpose-bound MAC key derived from the KEK (HMAC-SHA256(KEK, label)). The KEK itself never leaves this class. */
  macKey(label: string): Buffer { return createHmac('sha256', this.kek).update('qhands-verifier-mac|' + label).digest(); }
  /** One-time use of an issued V1 request: true the first time a request id is consumed, false on any replay. Persisted with the key file. */
  consumeV1(requestId: string, atMs: number): boolean {
    const u = (this.data.usedV1 ??= {});
    if (u[requestId] !== undefined) return false;
    u[requestId] = atMs; this.persist(); return true;
  }
  isV1Used(requestId: string) { return this.data.usedV1?.[requestId] !== undefined; }
  decision(taskId: string) { return this.data.decided[taskId]; }
  decide(taskId: string, kind: 'release' | 'refund') { if (!this.data.decided[taskId]) { this.data.decided[taskId] = kind; if (!this.deterministic) this.persist(); } }
}
