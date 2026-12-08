import Database from 'better-sqlite3';
import type { Status } from './status.js';

export interface TaskRow {
  id: string; agentToken: string; agentAccount: string; ownerAccount: string; agentPublicKey: string; agentKemPublicKey: string;
  question: string; placeLabel: string; lat: number; lon: number; radiusM: number; wageMicro: string; deadline: string;
  status: Status; workerAccount: string | null; workerPublicKey: string | null;
  nonceWord: string | null; nonceIssuedAt: string | null; escrowAccount: string | null; escrowCredNumber: number | null;
  deployTx: string | null; fundTx: string | null; releaseTx: string | null; refundTx: string | null;
  proofSealedJson: string | null; proofMetaJson: string | null; proofPlaintextSha256: string | null; proofCiphertextSha256: string | null; proofSubmittedAt: string | null;
  rejectReason: string | null; verdict: string | null; releaseKeyIndexesJson: string | null;
  receiptJson: string | null; receiptHash: string | null; anchorTx: string | null; anchorDataHex: string | null; anchorError: string | null;
  agentSecretHash: string; workerSecretHash: string | null;
  /** qhands_policy integration (null when the API runs without a policy contract) */
  pqKeyHash: string | null; hireSigJson: string | null;
  controlAccount: string | null; policyTaskId: string | null; policyPostTx: string | null; policyAcceptTx: string | null; policySubmitTx: string | null; attestTx: string | null; workerRecordTx: string | null; country: string | null; policyInstance?: string | null;
  /** custody v2 (tasks posted from 5 Dec 2026): '2' = 5-key threshold-4 escrow with a worker-pre-signed refund; null = v1 (4 keys, threshold 3) */
  custodyVersion?: string | null; workerPublicKeyB?: string | null;
  /** the agent's signed rejection (QHD1|policyTaskId|proofHash or none|sha256(reason)), stored at reject and sent to the verifier for an arbiter refund */
  disputeSig?: string | null;
  createdAt: string; updatedAt: string;
}

export interface ActionRow {
  id: string; taskId: string; kind: 'escrow_deploy' | 'fund' | 'release' | 'refund' | 'refund_presign' | 'policy_post' | 'policy_accept' | 'policy_submit_proof'; paramsJson: string; digest: string;
  rolesNeeded: string[]; sigs: Record<string, string>; state: 'open' | 'done' | 'failed'; resultTx: string | null; error: string | null; createdAt: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, agent_token TEXT NOT NULL, agent_account TEXT NOT NULL, owner_account TEXT NOT NULL, agent_public_key TEXT NOT NULL, agent_kem_public_key TEXT NOT NULL,
  question TEXT NOT NULL, place_label TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, radius_m INTEGER NOT NULL, wage_micro TEXT NOT NULL, deadline TEXT NOT NULL,
  status TEXT NOT NULL, worker_account TEXT, worker_public_key TEXT, nonce_word TEXT, nonce_issued_at TEXT, escrow_account TEXT, escrow_cred_number INTEGER,
  deploy_tx TEXT, fund_tx TEXT, release_tx TEXT, refund_tx TEXT,
  proof_sealed_json TEXT, proof_meta_json TEXT, proof_plaintext_sha256 TEXT, proof_ciphertext_sha256 TEXT, proof_submitted_at TEXT,
  reject_reason TEXT, verdict TEXT, release_key_indexes_json TEXT,
  receipt_json TEXT, receipt_hash TEXT, anchor_tx TEXT, anchor_data_hex TEXT, anchor_error TEXT,
  agent_secret_hash TEXT NOT NULL, worker_secret_hash TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_agent ON tasks(agent_token, created_at);
CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status);
CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL, kind TEXT NOT NULL, params_json TEXT NOT NULL, digest TEXT NOT NULL,
  roles_needed TEXT NOT NULL, sigs TEXT NOT NULL, state TEXT NOT NULL, result_tx TEXT, error TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS actions_task ON actions(task_id);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, at TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_task ON events(task_id);
`;

const SCHEMA_Q = `
CREATE TABLE IF NOT EXISTS qseals (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS qseals_task ON qseals(task_id);
CREATE INDEX IF NOT EXISTS qseals_day ON qseals(day, at);
CREATE TABLE IF NOT EXISTS dayroots (date TEXT PRIMARY KEY, json TEXT NOT NULL, ids_json TEXT NOT NULL, anchor_tx TEXT, anchor_block TEXT, anchor_error TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attack_runs (case_id TEXT PRIMARY KEY, pass INTEGER NOT NULL, moved INTEGER NOT NULL, verdict TEXT NOT NULL, at TEXT NOT NULL);
`;
const camel = (s: string) => s.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
const snake = (s: string) => s.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
const toTask = (r: Record<string, unknown> | undefined): TaskRow | undefined => (r ? (Object.fromEntries(Object.entries(r).map(([k, v]) => [camel(k), v])) as unknown as TaskRow) : undefined);
const toAction = (r: any): ActionRow | undefined => (r ? { id: r.id, taskId: r.task_id, kind: r.kind, paramsJson: r.params_json, digest: r.digest, rolesNeeded: JSON.parse(r.roles_needed), sigs: JSON.parse(r.sigs), state: r.state, resultTx: r.result_tx, error: r.error, createdAt: r.created_at } : undefined);

export class TaskBook {
  readonly db: Database.Database;
  constructor(file = ':memory:') {
    this.db = new Database(file); this.db.pragma('journal_mode = WAL'); this.db.exec(SCHEMA); this.db.exec(SCHEMA_Q);
    // additive migration: columns for the policy integration
    const have = new Set((this.db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map(c => c.name));
    for (const c of ['control_account', 'policy_task_id', 'policy_post_tx', 'policy_accept_tx', 'policy_submit_tx', 'attest_tx', 'worker_record_tx', 'country', 'pq_key_hash', 'hire_sig_json', 'policy_instance', 'custody_version', 'worker_public_key_b']) if (!have.has(c)) this.db.exec(`ALTER TABLE tasks ADD COLUMN ${c} TEXT`);
    // additive migration: the agent-signed dispute record
    if (!have.has('dispute_sig')) this.db.exec('ALTER TABLE tasks ADD COLUMN dispute_sig TEXT');
  }
  close() { this.db.close(); }

  insertTask(t: TaskRow) {
    const cols = Object.keys(t).map(snake);
    this.db.prepare(`INSERT INTO tasks (${cols.join(',')}) VALUES (${cols.map(c => '@' + camel(c)).join(',')})`).run(t as any);
  }
  getTask(id: string): TaskRow | undefined { return toTask(this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as any); }
  updateTask(id: string, patch: Partial<TaskRow>, now: string) {
    const entries = Object.entries({ ...patch, updatedAt: now });
    this.db.prepare(`UPDATE tasks SET ${entries.map(([k]) => `${snake(k)} = @${k}`).join(', ')} WHERE id = @__id`).run({ ...Object.fromEntries(entries), __id: id } as any);
  }
  listTasks(where: { status?: Status; agentToken?: string } = {}): TaskRow[] {
    const cl: string[] = [], args: any = {};
    if (where.status) { cl.push('status = @status'); args.status = where.status; }
    if (where.agentToken) { cl.push('agent_token = @agentToken'); args.agentToken = where.agentToken; }
    return (this.db.prepare(`SELECT * FROM tasks ${cl.length ? 'WHERE ' + cl.join(' AND ') : ''} ORDER BY created_at`).all(args) as any[]).map(r => toTask(r)!);
  }
  statsForAgent(token: string): Record<string, number> {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM tasks WHERE agent_token = ? GROUP BY status').all(token) as { status: string; n: number }[];
    return Object.fromEntries(rows.map(r => [r.status, r.n]));
  }

  insertAction(a: ActionRow) {
    this.db.prepare('INSERT INTO actions (id, task_id, kind, params_json, digest, roles_needed, sigs, state, result_tx, error, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(a.id, a.taskId, a.kind, a.paramsJson, a.digest, JSON.stringify(a.rolesNeeded), JSON.stringify(a.sigs), a.state, a.resultTx, a.error, a.createdAt);
  }
  getAction(id: string) { return toAction(this.db.prepare('SELECT * FROM actions WHERE id = ?').get(id)); }
  actionsForTask(taskId: string): ActionRow[] { return (this.db.prepare('SELECT * FROM actions WHERE task_id = ? ORDER BY created_at, rowid').all(taskId) as any[]).map(r => toAction(r)!); }
  updateAction(id: string, patch: Partial<Pick<ActionRow, 'paramsJson' | 'digest' | 'sigs' | 'state' | 'resultTx' | 'error'>>) {
    const cur = this.getAction(id)!; const n = { ...cur, ...patch };
    this.db.prepare('UPDATE actions SET params_json=?, digest=?, sigs=?, state=?, result_tx=?, error=? WHERE id=?').run(n.paramsJson, n.digest, JSON.stringify(n.sigs), n.state, n.resultTx, n.error, id);
  }

  // ---- Q-Seals and daily history roots
  addSeal(id: string, taskId: string, kind: string, at: string, json: string) { this.db.prepare('INSERT OR IGNORE INTO qseals (id, task_id, kind, day, at, json) VALUES (?,?,?,?,?,?)').run(id, taskId, kind, at.slice(0, 10), at, json); }
  sealsForTask(taskId: string): string[] { return (this.db.prepare('SELECT json FROM qseals WHERE task_id = ? ORDER BY at, rowid').all(taskId) as any[]).map(r => r.json as string); }
  sealsForDay(day: string): string[] { return (this.db.prepare('SELECT json FROM qseals WHERE day = ? ORDER BY at, id').all(day) as any[]).map(r => r.json as string); }
  sealDays(): string[] { return (this.db.prepare('SELECT DISTINCT day FROM qseals ORDER BY day').all() as any[]).map(r => r.day as string); }
  getDayRoot(date: string) { const r = this.db.prepare('SELECT * FROM dayroots WHERE date = ?').get(date) as any; return r ? { date: r.date as string, json: r.json as string, anchorTx: r.anchor_tx as string | null, anchorBlock: r.anchor_block as string | null, anchorError: r.anchor_error as string | null } : undefined; }
  latestDayRootBefore(date: string) { const r = this.db.prepare('SELECT * FROM dayroots WHERE date < ? ORDER BY date DESC LIMIT 1').get(date) as any; return r ? { date: r.date as string, json: r.json as string, anchorTx: r.anchor_tx as string | null, anchorBlock: r.anchor_block as string | null } : undefined; }
  putDayRoot(date: string, json: string, idsJson: string, now: string) { this.db.prepare('INSERT OR REPLACE INTO dayroots (date, json, ids_json, anchor_tx, anchor_block, anchor_error, created_at) VALUES (?,?,?,NULL,NULL,NULL,?)').run(date, json, idsJson, now); }
  setDayAnchor(date: string, tx: string | null, block: string | null, error: string | null) { this.db.prepare('UPDATE dayroots SET anchor_tx=?, anchor_block=?, anchor_error=? WHERE date=?').run(tx, block, error, date); }
  listDayRoots(): { date: string; anchorTx: string | null }[] { return (this.db.prepare('SELECT date, anchor_tx FROM dayroots ORDER BY date').all() as any[]).map(r => ({ date: r.date as string, anchorTx: r.anchor_tx as string | null })); }

  addEvent(taskId: string, at: string, type: string, data: unknown) { this.db.prepare('INSERT INTO events (task_id, at, type, data) VALUES (?,?,?,?)').run(taskId, at, type, JSON.stringify(data)); }
  events(taskId: string) { return (this.db.prepare('SELECT at, type, data FROM events WHERE task_id = ? ORDER BY id').all(taskId) as any[]).map(e => ({ at: e.at as string, type: e.type as string, data: JSON.parse(e.data) })); }
}
