import * as sdk from '@concordium/web-sdk';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { ChainConfig, defaultConfig, ensureDir } from './config.js';
import { addressForCredNumber, accountKeyHex } from './accounts.js';

/** The sponsor pays every transaction fee so that workers and escrows hold 0 CCD. Derived from the factory seed, never stored. */
export async function sponsorAccount(cfg: ChainConfig = defaultConfig()) {
  const { address } = await addressForCredNumber(cfg.sponsorIdentity, cfg.sponsorCred);
  return { address, accountAddress: sdk.AccountAddress.fromBase58(address) };
}
export function sponsorSigner(cfg: ChainConfig = defaultConfig()): sdk.AccountSigner {
  return sdk.buildAccountSigner(accountKeyHex(cfg.sponsorIdentity, cfg.sponsorCred, cfg));
}

export const BudgetConfigSchema = z.object({
  perAgentDailyTx: z.number().int().positive(),
  perWorkerDailyTx: z.number().int().positive(),
  perAgentDailyMicroCcd: z.number().int().positive(),
  perWorkerDailyMicroCcd: z.number().int().positive(),
  globalDailyMicroCcd: z.number().int().positive(),
});
export type BudgetConfig = z.infer<typeof BudgetConfigSchema>;

export class BudgetExceeded extends Error {
  constructor(public scope: 'agent' | 'worker' | 'global', public who: string, detail: string) {
    super(`Sponsor budget exceeded for ${scope} ${who}: ${detail}`);
    this.name = 'BudgetExceeded';
  }
}

interface Ledger { [day: string]: { agent: Record<string, { tx: number; micro: number }>; worker: Record<string, { tx: number; micro: number }>; globalMicro: number } }
const day = () => new Date().toISOString().slice(0, 10);

/**
 * Sponsor-fee budget guard: per-agent and per-worker daily limits, read from a config file.
 * Each sponsored tx costs about 5.5 to 8 CCD on testnet, including failed ones, so this limits what any single party can burn.
 */
export class SponsorBudget {
  readonly limits: BudgetConfig;
  private ledgerPath: string;
  private mem: Ledger | undefined;
  constructor(o: { configPath?: string; limits?: BudgetConfig; ledgerPath?: string; inMemory?: boolean } = {}, cfg: ChainConfig = defaultConfig()) {
    const p = o.configPath ?? cfg.budgetConfigPath;
    this.limits = o.limits ?? BudgetConfigSchema.parse(JSON.parse(readFileSync(p, 'utf8')));
    this.ledgerPath = o.ledgerPath ?? resolve(ensureDir(cfg.dataDir), 'sponsor-ledger.json');
    if (o.inMemory) this.mem = {};
  }
  private load(): Ledger { if (this.mem) return this.mem; return existsSync(this.ledgerPath) ? JSON.parse(readFileSync(this.ledgerPath, 'utf8')) : {}; }
  private save(l: Ledger) { if (this.mem) { this.mem = l; return; } writeFileSync(this.ledgerPath, JSON.stringify(l, null, 1)); }
  private today(l: Ledger) { return (l[day()] ??= { agent: {}, worker: {}, globalMicro: 0 }); }

  /** Throws BudgetExceeded if one more sponsored tx for these parties would break a daily limit. */
  assertAllowed(p: { agent?: string; worker?: string }): void {
    const t = this.today(this.load());
    if (t.globalMicro >= this.limits.globalDailyMicroCcd) throw new BudgetExceeded('global', 'all', `${t.globalMicro} microCCD spent today`);
    if (p.agent) { const a = t.agent[p.agent] ?? { tx: 0, micro: 0 }; if (a.tx >= this.limits.perAgentDailyTx || a.micro >= this.limits.perAgentDailyMicroCcd) throw new BudgetExceeded('agent', p.agent, `${a.tx} tx, ${a.micro} microCCD today`); }
    if (p.worker) { const w = t.worker[p.worker] ?? { tx: 0, micro: 0 }; if (w.tx >= this.limits.perWorkerDailyTx || w.micro >= this.limits.perWorkerDailyMicroCcd) throw new BudgetExceeded('worker', p.worker, `${w.tx} tx, ${w.micro} microCCD today`); }
  }
  /** Record the real fee the sponsor paid (from the finalized block item summary). */
  record(p: { agent?: string; worker?: string }, sponsorCostMicro: bigint): void {
    const l = this.load(); const t = this.today(l); const m = Number(sponsorCostMicro);
    t.globalMicro += m;
    for (const [scope, id] of [['agent', p.agent], ['worker', p.worker]] as const) {
      if (!id) continue;
      const e = (t[scope][id] ??= { tx: 0, micro: 0 }); e.tx++; e.micro += m;
    }
    this.save(l);
  }
  snapshot() { return this.today(this.load()); }
}
