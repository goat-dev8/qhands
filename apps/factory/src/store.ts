import type { Sql } from '@qhands/chain';

export const SCHEMA = [
  // one row per credential number ever handed out (or found taken on chain). cred_number and task_id are UNIQUE, so no two escrows can share an index.
  `CREATE TABLE IF NOT EXISTS factory_index (
     cred_number INTEGER PRIMARY KEY,
     task_id TEXT UNIQUE,
     address TEXT,
     source TEXT NOT NULL CHECK (source IN ('task','chain','seed')),
     prepares INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS factory_daily (day TEXT PRIMARY KEY, n INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS factory_nonces (nonce TEXT PRIMARY KEY, at BIGINT NOT NULL)`,
];

export class FactoryError extends Error {
  constructor(public code: 'daily_cap' | 'index_ceiling' | 'unknown_task' | 'too_many_prepares' | 'bad_request', public httpStatus: number, message: string) { super(message); this.name = 'FactoryError'; }
}

export interface Reservation { credNumber: number; address: string; taskId: string; created: boolean }

/** All state of the factory lives in Postgres. Every guarantee below is enforced by a constraint or a single atomic statement, not by process memory. */
export class FactoryStore {
  constructor(private sql: Sql, readonly limits: { dailyCap: number; ceiling: number; startAt: number; maxPreparesPerTask: number }) {}

  async init() { for (const s of SCHEMA) await this.sql.query(s); }

  /** True the first time a nonce is seen; false on replay. The primary key makes this atomic across concurrent requests and restarts. */
  async useNonce(nonce: string, nowMs: number): Promise<boolean> {
    await this.sql.query('DELETE FROM factory_nonces WHERE at < $1', [nowMs - 10 * 60_000]);
    const r = await this.sql.query('INSERT INTO factory_nonces (nonce, at) VALUES ($1, $2) ON CONFLICT (nonce) DO NOTHING', [nonce, nowMs]);
    return r.rowCount === 1;
  }

  /** Marks credential numbers as taken without spending a daily slot (indexes used by earlier runs, or found on chain). */
  async markTaken(nums: number[], source: 'chain' | 'seed') {
    for (const n of nums) await this.sql.query('INSERT INTO factory_index (cred_number, source) VALUES ($1, $2) ON CONFLICT (cred_number) DO NOTHING', [n, source]);
  }

  async usedCount() { return Number((await this.sql.query<{ n: string }>('SELECT COUNT(*) AS n FROM factory_index')).rows[0].n); }
  async dailyUsed(day: string) { return Number((await this.sql.query<{ n: number }>('SELECT n FROM factory_daily WHERE day = $1', [day])).rows[0]?.n ?? 0); }
  async byTask(taskId: string) { return (await this.sql.query<{ cred_number: number; address: string | null; prepares: number }>('SELECT cred_number, address, prepares FROM factory_index WHERE task_id = $1', [taskId])).rows[0]; }

  /**
   * Hands out one credential index for a task. Idempotent per taskId. The daily cap is one atomic upsert (it only increments while n < cap),
   * and the index is claimed by INSERT ... ON CONFLICT DO NOTHING on the primary key, so two parallel calls can never get the same index.
   * `isTaken` lets the caller skip indexes that already exist on chain; `addressFor` computes the escrow address of an index.
   */
  async reserve(taskId: string, day: string, isTaken: (n: number, address: string) => Promise<boolean>, addressFor: (n: number) => Promise<string>): Promise<Reservation> {
    const existing = await this.byTask(taskId);
    if (existing) return { credNumber: existing.cred_number, address: existing.address!, taskId, created: false };
    for (let n = this.limits.startAt; n <= this.limits.ceiling; n++) {
      const row = (await this.sql.query<{ source: string }>('SELECT source FROM factory_index WHERE cred_number = $1', [n])).rows[0];
      if (row) continue;
      const address = await addressFor(n);
      if (await isTaken(n, address)) { await this.markTaken([n], 'chain'); continue; }
      const got = await this.sql.tx(async q => {
        const d = await q.query('INSERT INTO factory_daily (day, n) VALUES ($1, 1) ON CONFLICT (day) DO UPDATE SET n = factory_daily.n + 1 WHERE factory_daily.n < $2 RETURNING n', [day, this.limits.dailyCap]);
        if (d.rowCount === 0) throw new FactoryError('daily_cap', 429, `The factory creates at most ${this.limits.dailyCap} escrows a day and today's limit is used up (resets at 00:00 UTC).`);
        const r = await q.query('INSERT INTO factory_index (cred_number, task_id, address, source) VALUES ($1, $2, $3, \'task\') ON CONFLICT DO NOTHING', [n, taskId, address]);
        if (r.rowCount === 1) return true;
        // the index or the task id was taken by a parallel call: give the daily slot back and look again
        await q.query('UPDATE factory_daily SET n = n - 1 WHERE day = $1', [day]);
        return false;
      });
      if (got) return { credNumber: n, address, taskId, created: true };
      const again = await this.byTask(taskId);
      if (again) return { credNumber: again.cred_number, address: again.address!, taskId, created: false };
    }
    throw new FactoryError('index_ceiling', 409, `No credential index is left under the factory ceiling of ${this.limits.ceiling}. Add a second factory identity before creating more escrows.`);
  }

  /** Counts a prepare for a reserved task; refuses unknown tasks, a mismatching index, and more than maxPreparesPerTask. */
  async countPrepare(taskId: string, credNumber: number): Promise<void> {
    const r = await this.sql.query('UPDATE factory_index SET prepares = prepares + 1 WHERE task_id = $1 AND cred_number = $2 AND prepares < $3', [taskId, credNumber, this.limits.maxPreparesPerTask]);
    if (r.rowCount === 1) return;
    const row = await this.byTask(taskId);
    if (!row || row.cred_number !== credNumber) throw new FactoryError('unknown_task', 404, 'This task has no reservation with that credential number.');
    throw new FactoryError('too_many_prepares', 429, `At most ${this.limits.maxPreparesPerTask} prepares are allowed per task.`);
  }
}
