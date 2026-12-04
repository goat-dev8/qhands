/** Minimal SQL surface shared by the escrow factory and the state store. Production uses Postgres (pg); tests use an in-process Postgres (PGlite). */
export interface Sql {
  query<R = Record<string, any>>(text: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number }>;
  /** Runs fn in one transaction. Any throw rolls everything back. */
  tx<T>(fn: (q: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Connects to Postgres with the DATABASE_URL (TLS required by the hosting provider). The URL is a secret and is never logged. */
export async function pgSql(connectionString: string, o: { max?: number } = {}): Promise<Sql> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString, max: o.max ?? (/localhost|127.0.0.1/.test(connectionString) ? 1 : 4), ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false } });
  const wrap = (c: { query: (t: string, p?: unknown[]) => Promise<any> }): Pick<Sql, 'query'> => ({ query: async (t, p) => { const r = await c.query(t, p as any[]); return { rows: r.rows, rowCount: r.rowCount ?? r.rows.length }; } });
  const self: Sql = {
    ...wrap(pool),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const inner: Sql = { ...wrap(c), tx: f => f(inner), close: async () => undefined };
        const r = await fn(inner);
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
    },
    close: () => pool.end(),
  };
  return self;
}

/** Adapter for @electric-sql/pglite (real Postgres semantics, in process) used by the unit tests. */
export function pgliteSql(db: { query: (t: string, p?: unknown[]) => Promise<{ rows: any[]; affectedRows?: number }>; transaction: <T>(f: (tx: any) => Promise<T>) => Promise<T>; close: () => Promise<void> }): Sql {
  const wrap = (c: { query: (t: string, p?: unknown[]) => Promise<{ rows: any[]; affectedRows?: number }> }): Pick<Sql, 'query'> => ({ query: async (t, p) => { const r = await c.query(t, p as any[]); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; } });
  return {
    ...wrap(db),
    tx: fn => db.transaction(async t => { const inner: Sql = { ...wrap(t), tx: f => f(inner), close: async () => undefined }; return fn(inner); }),
    close: () => db.close(),
  };
}
