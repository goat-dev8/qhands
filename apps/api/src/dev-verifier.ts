import type { WorkerCheck, WorkerVerifier } from './ports.js';

/**
 * M1 worker gate. DEV ONLY: an allow-list of dev accounts. This is NOT identity verification.
 * M2 replaces it with Concordium Verify & Access V1 (age >= 18, country of residence) behind the same WorkerVerifier interface.
 */
export class DevVerifier implements WorkerVerifier {
  private allowed: Set<string> | 'any';
  constructor(accounts: string[] | 'any') { this.allowed = accounts === 'any' ? 'any' : new Set(accounts); }
  static fromEnv(): DevVerifier {
    const v = process.env.HANDS_DEV_WORKERS;
    return new DevVerifier(v === '*' ? 'any' : (v ?? '').split(',').map(s => s.trim()).filter(Boolean));
  }
  add(account: string) { if (this.allowed !== 'any') this.allowed.add(account); }
  async verify(workerAccount: string): Promise<WorkerCheck> {
    const label = 'TEAM DEMO account for the no-wallet demo (not identity verification)';
    if (this.allowed === 'any' || this.allowed.has(workerAccount)) return { ok: true, level: 'DEV', label };
    return { ok: false, level: 'DEV', label, reason: 'account is not on the DEV worker allow-list' };
  }
}
