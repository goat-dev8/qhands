/**
 * Read-only Concordium access for the verifier. Its only dependencies are the Concordium SDK and grpc-js: no keys, no seed, no configuration files,
 * no database. It can read two things: the data registered by a transaction (anchors) and the key structure of an account (escrow design).
 */
import * as sdk from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { credentials } from '@grpc/grpc-js';

export const TESTNET_NODE = 'grpc.testnet.concordium.com:20000';

let shared: { key: string; client: ConcordiumGRPCNodeClient } | undefined;
/** TLS gRPC client. `node` is "host:port" (flag --grpc or env QHANDS_GRPC); the default is the public testnet node. */
export function client(node: string | undefined = process.env.QHANDS_GRPC): ConcordiumGRPCNodeClient {
  const target = node || TESTNET_NODE; if (shared?.key === target) return shared.client;
  const m = /^([^:/\s]+):(\d{1,5})$/.exec(target); if (!m) throw new Error(`node must be host:port, got "${target}"`);
  shared = { key: target, client: new ConcordiumGRPCNodeClient(m[1]!, Number(m[2]), credentials.createSsl(), { timeout: 20_000 }) };
  return shared.client;
}

async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e) { last = e; await new Promise(r => setTimeout(r, 800 * (i + 1))); } }
  throw new Error('node read failed: ' + (last instanceof Error ? last.message : String(last)));
}

export interface AnchorReadback { found: boolean; dataHex?: string; matches: boolean; sender?: string; blockHash?: string }

/** Pure part of readAnchor. Sponsored (v1) transactions summarise as { dataRegistered }; older shapes carry a DataRegistered event. */
export function anchorFromBlockItem(item: any, expectedDataHex?: string): AnchorReadback {
  const s = item?.outcome?.summary;
  const ev = s?.dataRegistered ?? (s?.events ?? []).find((e: any) => e.tag === 'DataRegistered');
  if (!ev) return { found: false, matches: false };
  const raw = ev.data;
  const hex = String(typeof raw === 'string' ? raw : raw?.hex ?? '').toLowerCase();
  return { found: true, dataHex: hex, matches: expectedDataHex ? hex === expectedDataHex.toLowerCase() : true, sender: String(s.sender?.address ?? s.sender ?? ''), blockHash: String(item.outcome.blockHash) };
}

/** Reads the registered data of a transaction from the chain and compares it with what is expected. */
export async function readAnchor(txHash: string, expectedDataHex?: string, node?: string): Promise<AnchorReadback> {
  const item = await retry(() => client(node).getBlockItemStatus(sdk.TransactionHash.fromHexString(txHash)));
  return anchorFromBlockItem(item, expectedDataHex);
}

export interface KeyStructure { accountThreshold?: number; credentialThreshold: number; keyIndexes: number[]; keys: Record<number, string> }

/** The first credential's key set and thresholds of an account, as the node reports them. */
export async function readKeyStructure(address: string, node?: string): Promise<KeyStructure> {
  const ai = await retry(() => client(node).getAccountInfo(sdk.AccountAddress.fromBase58(address)));
  const cred: any = Object.values(ai.accountCredentials)[0]; const c = cred.value.contents;
  return {
    accountThreshold: ai.accountThreshold as number, credentialThreshold: c.credentialPublicKeys.threshold as number,
    keyIndexes: Object.keys(c.credentialPublicKeys.keys).map(Number).sort((a, b) => a - b),
    keys: Object.fromEntries(Object.entries(c.credentialPublicKeys.keys).map(([i, k]: [string, any]) => [Number(i), k.verifyKey as string])),
  };
}

/**
 * Escrow designs, one table row per custody version. Adding a version means adding a row; nothing else changes.
 * TODO(feat/custody-v3): custody v3 (4 keys {worker, workerB, verifierA, verifierB}, threshold 4) is built on the feat/custody-v3 branch; add its row
 * here with the final key indexes once that branch fixes them, and select it from the flags the way `workerB` selects v2.
 */
export const CUSTODY_DESIGNS = {
  1: { keys: 4, threshold: 3, index: { agent: 0, worker: 1, verifierA: 2, verifierB: 3 } },
  2: { keys: 5, threshold: 4, index: { agent: 0, worker: 1, verifierA: 2, verifierB: 3, workerB: 4 } },
} as const satisfies Record<number, { keys: number; threshold: number; index: Record<string, number> }>;
export type CustodyVersion = keyof typeof CUSTODY_DESIGNS;
export type ExpectedKeys = Partial<Record<'agent' | 'worker' | 'workerB' | 'verifierA' | 'verifierB', string>>;

/** v2 when a second worker key is given, else v1 (or the version named explicitly). */
export const custodyVersionOf = (k: ExpectedKeys): CustodyVersion => (k.workerB ? 2 : 1);

/** Pure check of a read key structure against the design of its custody version: account threshold 1, the credential threshold, the key count and the key at every index. */
export function escrowStructureMatches(s: KeyStructure, expected: ExpectedKeys, version: CustodyVersion = custodyVersionOf(expected)) {
  const d = CUSTODY_DESIGNS[version];
  const roles = Object.entries(d.index) as [keyof ExpectedKeys, number][];
  const keysOk = s.keyIndexes.length === d.keys && roles.every(([role, i]) => !!expected[role] && s.keys[i]?.toLowerCase() === expected[role]!.toLowerCase());
  return { custodyVersion: version, matchesDesign: (s.accountThreshold ?? 1) === 1 && s.credentialThreshold === d.threshold && keysOk };
}

export async function verifyEscrowStructure(address: string, expected: ExpectedKeys, node?: string) {
  const s = await readKeyStructure(address, node);
  return { ...s, ...escrowStructureMatches(s, expected) };
}
