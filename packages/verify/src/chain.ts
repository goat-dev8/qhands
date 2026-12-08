/**
 * Read-only chain reader for the 0.2 commands. Every read goes to a public Concordium node over TLS gRPC; transaction reads fall back to the
 * public wallet-proxy REST API when the node is unreachable or rate-limits (HTTP 429 / RESOURCE_EXHAUSTED). Nothing here can sign or send.
 */
import * as sdk from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { credentials } from '@grpc/grpc-js';
import { createHash } from 'node:crypto';
import { CIS8004_SCHEMA_B64, CIS8004_SCHEMA_VERSION } from './cis8004-schema.js';
import type { KeyStructure } from './chain-read.js';

export type Network = 'testnet' | 'mainnet';
export const NETWORKS = {
  testnet: {
    node: 'grpc.testnet.concordium.com:20000', walletProxy: 'https://wallet-proxy.testnet.concordium.com',
    registry: '<12802,0>', cis8: '<12801,0>', genesis: '4221332d34e1694168c2a0c0b3fd0f27', policy: '<13232,0>', policyPrevious: '<13225,0>',
  },
  mainnet: {
    node: 'grpc.mainnet.concordium.software:20000', walletProxy: 'https://wallet-proxy.mainnet.concordium.software',
    registry: '<10082,0>', cis8: '<10081,0>', genesis: '9dd9ca4d19e9393877d2c44b70f89acb', policy: null, policyPrevious: null,
  },
} as const;
export const BADGE_REST = 'https://agent-registry-mcp.concordium.com';

export interface Transfer { from: string; to: string; amountMicro: string; tokenId: string; memo: string | null }
export interface TxRead {
  found: boolean; ok: boolean; sender: string; transfers: Transfer[]; dataHex: string | null; blockHash: string | null;
  /** contract updates of the transaction: "<index,subindex>" and the receive name, e.g. "qhands_policy.attest_refund" */
  updates: { contract: string; receiveName: string; paramHex: string | null }[];
  source: 'node' | 'wallet-proxy';
}
export interface SignerSet { senderKeyIndexes: number[]; sponsorKeyIndexes: number[] }
export interface ViewResult { ok: boolean; returnHex?: string; reject?: string }
export interface AgentRecord { tokenId: string; ownerAccount: string; status: string; agentUri: string | null; agentWallet: string | null; metadataHashHex: string | null }

/** Everything a 0.2 command reads from the chain. Injected, so all logic is testable offline. */
export interface ChainReader {
  tx(hash: string): Promise<TxRead>;
  keys(address: string): Promise<KeyStructure>;
  signers(hash: string): Promise<SignerSet | null>;
  view(contract: string, receiveName: string, paramHex: string): Promise<ViewResult>;
  agentOf(registry: string, token: string): Promise<AgentRecord | null>;
  instance(contract: string): Promise<{ exists: boolean; name?: string }>;
}

/** A failed connection, a timeout, an unreachable node or a rate limit says nothing about a claim. */
export function isNetworkError(e: unknown): boolean {
  const parts: string[] = []; let x: any = e;
  for (let i = 0; x && i < 4; i++, x = x.cause) parts.push(`${x.code ?? ''} ${x.name ?? ''} ${x.message ?? ''}`);
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR|socket hang up|network|TimeoutError|AbortError|timed? ?out|terminated|UNAVAILABLE|DEADLINE_EXCEEDED|RESOURCE_EXHAUSTED|\b429\b|No connection established|connect/i.test(parts.join(' '));
}
const isNotFound = (e: unknown) => /NOT_FOUND|not found/i.test(`${(e as any)?.code ?? ''} ${(e as any)?.message ?? ''}`);

export function parseContract(c: string): { index: bigint; subindex: bigint } {
  const m = /^<(\d+),(\d+)>$/.exec(c); if (!m) throw new Error(`contract must look like <index,subindex>, got "${c}"`);
  return { index: BigInt(m[1]!), subindex: BigInt(m[2]!) };
}

/** Text of a CBOR text-string memo (major type 3), decoded by hand. */
export function cborText(hex: string | null | undefined): string | null {
  if (!hex || !/^[0-9a-f]*$/i.test(hex)) return null;
  try {
    const b = Buffer.from(hex, 'hex'); const first = b[0]; if (first === undefined || (first >> 5) !== 3) return null;
    const addl = first & 31; let len: number, off: number;
    if (addl < 24) { len = addl; off = 1; } else if (addl === 24) { len = b[1]!; off = 2; } else if (addl === 25) { len = b.readUInt16BE(1); off = 3; } else return null;
    return b.length === off + len ? b.subarray(off, off + len).toString('utf8') : null;
  } catch { return null; }
}
/** Memo as the node reports it (CborMemo object, hex string or null). */
export function memoText(m: any): string | null {
  if (m == null) return null;
  if (typeof m === 'string') return /^[0-9a-f]+$/i.test(m) && m.length % 2 === 0 ? cborText(m) ?? m : m;
  const d = m.decoded ?? (typeof m.toString === 'function' && m.toString !== Object.prototype.toString ? m.toString() : null);
  if (typeof d === 'string') return /^[0-9a-f]+$/i.test(d) && d.length % 2 === 0 ? cborText(d) ?? d : d;
  if (m.bytes) return cborText(Buffer.from(m.bytes).toString('hex'));
  return null;
}
const addr = (a: any) => String(a?.address ?? a ?? '');
const paramHex = (m: any): string | null => { if (m == null) return null; if (typeof m === 'string') return m.toLowerCase(); const b = m.buffer ?? m.value; try { return b ? Buffer.from(b).toString('hex') : null; } catch { return null; } };

/** Pure: a node getBlockItemStatus answer as a TxRead. */
export function txFromBlockItem(item: any): TxRead {
  const s = item?.outcome?.summary ?? {};
  const events: any[] = s.events ?? [];
  const transfers = events.filter(e => e.tag === 'TokenTransfer').map(e => ({ from: addr(e.from), to: addr(e.to), amountMicro: String(e.amount?.value ?? '0'), tokenId: String(e.tokenId), memo: memoText(e.memo) }));
  const reg = s.dataRegistered ?? events.find(e => e.tag === 'DataRegistered');
  const raw = reg?.data; const dataHex = reg ? String(typeof raw === 'string' ? raw : raw?.hex ?? '').toLowerCase() : null;
  const updates = events.filter(e => e.tag === 'Updated' || e.tag === 'updated').map(e => ({ contract: `<${e.address?.index},${e.address?.subindex ?? 0}>`, receiveName: String(e.receiveName?.value ?? e.receiveName ?? ''), paramHex: paramHex(e.message) }));
  const type = String(s.transactionType ?? s.type ?? '');
  const ok = item?.status === 'finalized' && !s.rejectReason && type !== 'failed';
  return { found: true, ok, sender: addr(s.sender), transfers, dataHex, blockHash: item?.outcome?.blockHash ? String(item.outcome.blockHash) : null, updates, source: 'node' };
}

/** Pure: a wallet-proxy /v0/submissionStatus answer as a TxRead. */
export function txFromWalletProxy(j: any): TxRead {
  if (!j || j.status === 'absent') return { found: false, ok: false, sender: '', transfers: [], dataHex: null, blockHash: null, updates: [], source: 'wallet-proxy' };
  const ok = j.status === 'finalized' && j.outcome === 'success';
  const transfers = j.to && j.tokenAmount ? [{ from: String(j.sender ?? ''), to: String(j.to), amountMicro: String(j.tokenAmount.value), tokenId: String(j.tokenId ?? ''), memo: cborText(j.memo) }] : [];
  const updates = (j.trace ?? []).filter((t: any) => t.type === 'updated').map((t: any) => ({ contract: `<${t.address?.index},${t.address?.subindex ?? 0}>`, receiveName: String(t.receiveName ?? ''), paramHex: typeof t.message === 'string' ? t.message.toLowerCase() : null }));
  return { found: true, ok, sender: String(j.sender ?? ''), transfers, dataHex: j.registeredData ? String(j.registeredData).toLowerCase() : null, blockHash: j.blockHashes?.[0] ?? null, updates, source: 'wallet-proxy' };
}

/** CIS-2 style token address of a registry token: base58check of (2, index, subindex, token id bytes). */
export function tokenAddress(token: number | bigint | string, index: number): string {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const leb = (n: number) => { const o: number[] = []; do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; o.push(b); } while (n); return o; };
  const sha = (b: Buffer) => createHash('sha256').update(b).digest();
  const id = Buffer.alloc(8); id.writeBigUInt64LE(BigInt(token));
  const p = Buffer.from([2, ...leb(index), ...leb(0), ...id]);
  const full = Buffer.concat([p, sha(sha(p)).subarray(0, 4)]);
  let n = BigInt('0x' + full.toString('hex')); let s = '';
  while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; }
  for (const b of full) { if (b === 0) s = '1' + s; else break; }
  return s;
}

const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
const schema = () => Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer;
/** Pure: decodes CIS-8004.agentOf's return value. null = no such token. */
export function decodeAgentOf(returnHex: string): AgentRecord | null {
  const v: any = sdk.deserializeReceiveReturnValue(Buffer.from(returnHex, 'hex') as unknown as ArrayBuffer, schema(), CN, sdk.EntrypointName.fromStringUnchecked('agentOf'), CIS8004_SCHEMA_VERSION as any);
  const a = v?.Some?.[0]; if (!a) return null;
  const idLe = Buffer.from(String(a.token_id), 'hex');
  return {
    tokenId: idLe.length === 8 ? idLe.readBigUInt64LE().toString() : String(a.token_id), ownerAccount: String(a.owner_account),
    status: Object.keys(a.status ?? {})[0] ?? 'Unknown', agentUri: a.agent_uri?.Some?.[0] ?? null, agentWallet: a.agent_wallet?.Some?.[0] ?? null,
    metadataHashHex: a.metadata_hash?.Some ? Buffer.from(a.metadata_hash.Some[0].map(Number)).toString('hex') : null,
  };
}

async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; if (isNotFound(e) || !isNetworkError(e)) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
  }
  throw last;
}

/** The real reader: public node first, wallet-proxy REST for transaction reads when the node cannot answer. */
export function nodeChain(o: { network?: Network; grpc?: string; fetch?: typeof fetch } = {}): ChainReader {
  const net = NETWORKS[o.network ?? 'testnet'];
  const target = o.grpc || process.env.QHANDS_GRPC || net.node;
  const m = /^([^:/\s]+):(\d{1,5})$/.exec(target); if (!m) throw new Error(`node must be host:port, got "${target}"`);
  let c: ConcordiumGRPCNodeClient | undefined;
  const cl = () => (c ??= new ConcordiumGRPCNodeClient(m[1]!, Number(m[2]), credentials.createSsl(), { timeout: 15_000 }));
  const f = o.fetch ?? fetch;
  // once the node has failed with a network error, node reads fail fast for a minute instead of retrying every call
  let downUntil = 0;
  const nodeCall = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (Date.now() < downUntil) throw Object.assign(new Error('node not reachable (it failed moments ago)'), { code: 'UNAVAILABLE' });
    try { return await retry(fn); } catch (e) { if (!isNotFound(e) && isNetworkError(e)) downUntil = Date.now() + 60_000; throw e; }
  };
  const proxy = async (hash: string): Promise<TxRead> => {
    for (let i = 0; i < 3; i++) {
      const r = await f(`${net.walletProxy}/v0/submissionStatus/${hash}`, { signal: AbortSignal.timeout(20_000) });
      if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 1500 * (i + 1))); continue; }
      if (!r.ok) throw new Error(`wallet-proxy answered ${r.status}`);
      return txFromWalletProxy(await r.json());
    }
    throw new Error('wallet-proxy answered 429/5xx three times (network)');
  };
  return {
    async tx(hash) {
      if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error(`not a transaction hash: "${hash.slice(0, 20)}"`);
      try { return txFromBlockItem(await nodeCall(() => cl().getBlockItemStatus(sdk.TransactionHash.fromHexString(hash)))); }
      catch (e) {
        if (isNotFound(e)) return { found: false, ok: false, sender: '', transfers: [], dataHex: null, blockHash: null, updates: [], source: 'node' };
        if (!isNetworkError(e)) throw e;
        return proxy(hash);
      }
    },
    async keys(address) {
      const addl: any = await nodeCall(() => cl().getAccountInfo(sdk.AccountAddress.fromBase58(address)));
      const cred: any = Object.values(addl.accountCredentials)[0]; const k = cred.value.contents.credentialPublicKeys;
      return {
        accountThreshold: Number(addl.accountThreshold), credentialThreshold: Number(k.threshold),
        keyIndexes: Object.keys(k.keys).map(Number).sort((a, b) => a - b),
        keys: Object.fromEntries(Object.entries(k.keys).map(([i, v]: [string, any]) => [Number(i), String(v.verifyKey)])),
      };
    },
    async signers(hash) {
      const item: any = await nodeCall(() => cl().getBlockItemStatus(sdk.TransactionHash.fromHexString(hash)));
      const blockHash = item.outcome?.blockHash ? String(item.outcome.blockHash) : ''; if (!blockHash) return null;
      const call = (cl() as any).client.getBlockItems({ blockHashInput: { oneofKind: 'given', given: { value: Buffer.from(blockHash, 'hex') } } });
      for await (const bi of call.responses) {
        if (Buffer.from(bi.hash?.value ?? []).toString('hex') !== hash.toLowerCase()) continue;
        const at: any = bi.blockItem?.accountTransactionV1 ?? bi.blockItem?.accountTransaction; if (!at) return null;
        const idx = (s: any): number[] => Object.values(s?.signatures ?? {}).flatMap((cr: any) => Object.keys(cr.signatures ?? {}).map(Number)).sort((a, b) => a - b);
        return { senderKeyIndexes: idx(at.signatures?.senderSignatures ?? at.signature), sponsorKeyIndexes: idx(at.signatures?.sponsorSignatures) };
      }
      return null;
    },
    async view(contract, receiveName, paramHex) {
      const a = parseContract(contract);
      const res: any = await nodeCall(() => cl().invokeContract({ contract: sdk.ContractAddress.create(a.index, a.subindex), method: sdk.ReceiveName.fromString(receiveName), parameter: sdk.Parameter.fromHexString(paramHex), energy: sdk.Energy.create(100_000n) } as any));
      if (res.tag === 'success') return { ok: true, returnHex: Buffer.from(res.returnValue?.buffer ?? []).toString('hex') };
      return { ok: false, reject: JSON.stringify(res.reason ?? {}, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 160) };
    },
    async agentOf(registry, token) {
      const id = Buffer.alloc(8); id.writeBigUInt64LE(BigInt(token));
      const param = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('agentOf'), id.toString('hex'), schema(), CIS8004_SCHEMA_VERSION as any);
      const r = await this.view(registry, 'CIS-8004.agentOf', Buffer.from(param.buffer).toString('hex'));
      if (!r.ok || !r.returnHex) throw new Error('agentOf did not succeed: ' + (r.reject ?? 'no return value'));
      return decodeAgentOf(r.returnHex);
    },
    async instance(contract) {
      const a = parseContract(contract);
      try { const i: any = await nodeCall(() => cl().getInstanceInfo(sdk.ContractAddress.create(a.index, a.subindex))); return { exists: true, name: String(i.name?.value ?? i.name ?? '') }; }
      catch (e) { if (isNotFound(e)) return { exists: false }; throw e; }
    },
  };
}
