import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, EXPLORER_TX } from '@qhands/chain';

export interface LiveTx { label: string; hash: string; explorer: string; ok: boolean; reject?: string | null; costMicroCcd?: string; sponsorCostMicroCcd?: string; note?: string }
export const liveTx = (label: string, hash: string, ok: boolean, o: Partial<LiveTx> = {}): LiveTx => ({ label, hash, explorer: EXPLORER_TX(hash), ok, ...o });
/** Writes evidence/a2a-<ts>-<kind>.json. Public facts only: hashes, addresses, token ids. */
export function writeEvidence(kind: string, body: Record<string, unknown>): string {
  const f = resolve(REPO_ROOT, `evidence/a2a-${new Date().toISOString().replace(/[:.]/g, '-')}-${kind}.json`);
  writeFileSync(f, JSON.stringify({ network: 'concordium-testnet', kind, at: new Date().toISOString(), ...body }, (_k, v) => typeof v === 'bigint' ? String(v) : v, 1));
  return f;
}
