/**
 * A worker's own contract call (accept, submit_proof) can land on chain while the page never learns its hash: the wallet answers late,
 * the tab reloads, or a second press is refused with "Duplicate nonce" because the sponsored transaction is already used. The API can find
 * and check such a transaction itself (POST /tasks/:id/wallet-tx: sender, method, parameter and contract must equal the open action).
 */
export type Post = (path: string) => Promise<{ status: number; body: any }>;
/** Wallet errors that mean "this transaction may already be on chain". */
export const mayHaveLanded = (msg: string) => /duplicate nonce|nonce (too low|already used)|timed? ?out|failed to fetch|network/i.test(msg);
/** Asks the API to find the landed transaction. Returns its hash, or null when nothing matching is on chain (yet). */
export async function pickUpWalletTx(taskId: string, post: Post, o: { tries?: number; waitMs?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<string | null> {
  const tries = o.tries ?? 1, sleep = o.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  for (let i = 0; i < tries; i++) {
    const r = await post(`/tasks/${taskId}/wallet-tx`);
    if (r.status === 200 && r.body?.tx?.hash) return r.body.tx.hash as string;
    if (r.status !== 404) return null; // refused or not an open wallet action: never guess
    if (i < tries - 1) await sleep(o.waitMs ?? 5000);
  }
  return null;
}

/** A wallet that never answers (extension asleep, popup lost) must not freeze the page: give up after `ms` and let the caller ask again. */
export class WalletTimeout extends Error { constructor(ms: number) { super(`The wallet did not answer within ${Math.round(ms / 1000)} s (no popup appeared)`); this.name = 'WalletTimeout'; } }
export function withWalletTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const h = setTimeout(() => reject(new WalletTimeout(ms)), ms);
    p.then(v => { clearTimeout(h); resolve(v); }, e => { clearTimeout(h); reject(e); });
  });
}

/** What the phone card says about agent 1722's photo check: the four-part binding when it ran, else just the hash. */
export function photoCheckWords(pc: { match?: boolean; binding?: { ok: boolean }[] | null }, hashOnly: string): string {
  if (!pc.match) return 'MISMATCH';
  const b = pc.binding;
  if (Array.isArray(b) && b.length >= 4 && b.every(x => x.ok)) return 'the capture link, the nonce word, the time window and the image were all checked, and the photo hash matched';
  return hashOnly;
}
/** The wallet already has a prompt open (an earlier request nobody finished). */
export const promptAlreadyOpen = (msg: string) => /another prompt|prompt is already open|already open|request.*pending/i.test(msg);
/** The hash of the photo sealed on the phone: what this page knows, else what the server recorded at upload (capture-info). null when neither is known yet. */
export async function proofHashFor(known: string | null | undefined, fetchCapture: () => Promise<{ photo?: { plaintextSha256?: string | null } | null } | null | undefined>): Promise<string | null> {
  if (known) return known;
  try { const c = await fetchCapture(); const h = c?.photo?.plaintextSha256; return typeof h === 'string' && /^[0-9a-f]{64}$/i.test(h) ? h : null; } catch { return null; }
}
