/**
 * Read-only access to the official CIS-8004 agent registry <12802,0>.
 * Only invokeContract dry-runs of view entrypoints. Nothing here can register, update or revoke anything.
 *
 * We read the chain ourselves: the hosted badge service rate-limits (HTTP 429) and reports that as "invalid".
 * Here, any read error means 'unknown', never 'invalid'.
 */
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { getClient, withRetry } from './client.js';
import { safeErr } from './redact.js';
import { CIS8004_SCHEMA_B64, CIS8004_SCHEMA_VERSION, CIS8004_MODULE_REF } from './cis8004-schema.js';

export const REGISTRY = { index: 12802n, subindex: 0n } as const;
export const REGISTRY_CAIP = 'ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0';
export const BADGE_EXTENSION_URI = 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1';
const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
const schema = () => Buffer.from(CIS8004_SCHEMA_B64, 'base64') as unknown as ArrayBuffer;

export const tokenIdBytes = (token: number | bigint | string): Buffer => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(token)); return b; };

/** CIS-2 style token address string used in the badge block: base58check of (2, index, subindex, token id bytes). */
export function tokenAddress(token: number | bigint | string, index = Number(REGISTRY.index)): string {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const leb = (n: number) => { const o: number[] = []; do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; o.push(b); } while (n); return o; };
  const sha = (b: Buffer) => createHash('sha256').update(b).digest();
  const p = Buffer.from([2, ...leb(index), ...leb(0), ...tokenIdBytes(token)]);
  const full = Buffer.concat([p, sha(sha(p)).subarray(0, 4)]);
  let n = BigInt('0x' + full.toString('hex')); let s = '';
  while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; }
  for (const b of full) { if (b === 0) s = '1' + s; else break; }
  return s;
}

/** The reverse of tokenAddress: the decimal registry token id of a badge address (base58check), or null when it is not a valid address of this registry. */
export function tokenFromAddress(address: string, index = Number(REGISTRY.index)): string | null {
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  if (!address || address.length > 64) return null;
  let n = 0n;
  for (const ch of address) { const i = A.indexOf(ch); if (i < 0) return null; n = n * 58n + BigInt(i); }
  let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex;
  let bytes = Buffer.from(hex, 'hex');
  const zeros = address.length - address.replace(/^1+/, '').length;
  bytes = Buffer.concat([Buffer.alloc(zeros), bytes]);
  if (bytes.length < 5) return null;
  const payload = bytes.subarray(0, bytes.length - 4), sum = bytes.subarray(bytes.length - 4);
  const sha = (b: Buffer) => createHash('sha256').update(b).digest();
  if (!sha(sha(payload)).subarray(0, 4).equals(sum)) return null;
  let pos = 0; if (payload[pos++] !== 2) return null;
  const leb = (): number | null => { let v = 0, shift = 0; for (;;) { if (pos >= payload.length || shift > 28) return null; const b = payload[pos++]; v |= (b & 0x7f) << shift; if (!(b & 0x80)) return v; shift += 7; } };
  const idx = leb(), sub = leb();
  if (idx !== index || sub !== 0 || payload.length - pos !== 8) return null;
  return payload.readBigUInt64LE(pos).toString();
}

export interface AgentRecord {
  tokenId: string; // decimal
  ownerAccount: string;
  status: 'Active' | 'Revoked' | string;
  agentUri: string | null;
  agentWallet: string | null;
  metadataHashHex: string | null;
  registeredAt: string;
  revokedAt: string | null;
}

/** Decodes the return value of CIS-8004.agentOf (hex of the raw bytes) with the embedded schema. Returns null for an unregistered token. */
export function decodeAgentOf(returnValueHex: string): AgentRecord | null {
  const v: any = sdk.deserializeReceiveReturnValue(Buffer.from(returnValueHex, "hex") as unknown as ArrayBuffer, schema(), CN, sdk.EntrypointName.fromStringUnchecked('agentOf'), CIS8004_SCHEMA_VERSION as any);
  const a = v?.Some?.[0];
  if (!a) return null;
  const idLe = Buffer.from(String(a.token_id), 'hex');
  return {
    tokenId: idLe.length === 8 ? idLe.readBigUInt64LE().toString() : String(a.token_id),
    ownerAccount: String(a.owner_account),
    status: Object.keys(a.status ?? {})[0] ?? 'Unknown',
    agentUri: a.agent_uri?.Some?.[0] ?? null,
    agentWallet: a.agent_wallet?.Some?.[0] ?? null,
    metadataHashHex: a.metadata_hash?.Some ? Buffer.from(a.metadata_hash.Some[0].map(Number)).toString('hex') : null,
    registeredAt: String(a.registered_at),
    revokedAt: a.revoked_at?.Some?.[0] ?? null,
  };
}

export type ReadResult<T> = { ok: true; value: T } | { ok: false; unknown: true; error: string };

/** invokeContract dry-run of agentOf. A failed read is { ok:false }, which callers must treat as 'unknown'. */
export async function readAgent(token: number | bigint | string): Promise<ReadResult<AgentRecord | null>> {
  try {
    const param = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('agentOf'), tokenIdBytes(token).toString('hex'), schema(), CIS8004_SCHEMA_VERSION as any);
    const r: any = await withRetry(() => getClient().invokeContract({ contract: sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex), method: sdk.ReceiveName.fromStringUnchecked('CIS-8004.agentOf'), parameter: param }), { label: 'agentOf' });
    if (r.tag !== 'success' || !r.returnValue) return { ok: false, unknown: true, error: 'agentOf invocation did not succeed' };
    return { ok: true, value: decodeAgentOf(Buffer.from(r.returnValue.buffer).toString('hex')) };
  } catch (e) { return { ok: false, unknown: true, error: safeErr(e) }; }
}

/** getMetadata(token, key) dry-run, e.g. the PQ key hash stored under a custom key. Returns the UTF-8 value or null. */
export async function readMetadataValue(token: number | bigint | string, key: string): Promise<ReadResult<string | null>> {
  try {
    const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
    const param = Buffer.concat([Buffer.from([8]), tokenIdBytes(token), u32(Buffer.byteLength(key)), Buffer.from(key)]);
    const r: any = await withRetry(() => getClient().invokeContract({ contract: sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex), method: sdk.ReceiveName.fromStringUnchecked('CIS-8004.getMetadata'), parameter: sdk.Parameter.fromBuffer(param as unknown as ArrayBuffer) }), { label: "getMetadata" });
    if (r.tag !== 'success' || !r.returnValue) return { ok: true, value: null };
    const buf = Buffer.from(r.returnValue.buffer);
    // return value is Option<bytes>: 0 = None, 1 + u32 length + bytes
    if (buf.length === 0 || buf[0] === 0) return { ok: true, value: null };
    const len = buf.readUInt32LE(1);
    return { ok: true, value: buf.subarray(5, 5 + len).toString('utf8') };
  } catch (e) { return { ok: false, unknown: true, error: safeErr(e) }; }
}

// ---------- agent card fetch (SSRF-guarded) ----------

const isPrivateIp = (ip: string): boolean => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|fc|fd|fe80)/i.test(ip);

export async function assertPublicHttps(url: string): Promise<URL> {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw Object.assign(new Error('agent card URL must be https'), { code: 'CARD_URL_REJECTED' });
  if (net.isIP(u.hostname)) { if (isPrivateIp(u.hostname)) throw Object.assign(new Error('agent card host is a private address'), { code: 'CARD_URL_REJECTED' }); }
  else {
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (addrs.some(a => isPrivateIp(a.address))) throw Object.assign(new Error('agent card host resolves to a private address'), { code: 'CARD_URL_REJECTED' });
  }
  return u;
}

export interface CardFetch { status: number; body: Buffer }
export type CardFetcher = (url: string) => Promise<CardFetch>;
const MAX_CARD_BYTES = 256 * 1024;

export const fetchCard: CardFetcher = async url => {
  let current = url;
  for (let hop = 0; hop < 3; hop++) {
    await assertPublicHttps(current);
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 8000);
    try {
      const r = await fetch(current, { redirect: 'manual', signal: ac.signal, headers: { accept: 'application/json', 'user-agent': 'hands-badge-check/1' } });
      if ([301, 302, 307, 308].includes(r.status) && r.headers.get('location')) { current = new URL(r.headers.get('location')!, current).toString(); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_CARD_BYTES) throw Object.assign(new Error('agent card too large'), { code: 'CARD_TOO_LARGE' });
      return { status: r.status, body: buf };
    } finally { clearTimeout(t); }
  }
  throw Object.assign(new Error('too many redirects'), { code: 'CARD_REDIRECTS' });
};

// ---------- badge derivation ----------

export type BadgeState = 'valid' | 'invalid' | 'unknown';
export interface BadgeChecks { registered: boolean; active: boolean; cardServed: boolean | null; hashMatchesChain: boolean | null; badgeBlockNamesToken: boolean | null; ownerMatches: boolean | null }
export interface BadgeReport {
  state: BadgeState;
  token: string;
  reason: string;
  checks: BadgeChecks;
  agent: AgentRecord | null;
  cardSha256: string | null;
  card: { name?: string; description?: string } | null;
  pqKeyHash: string | null;
}

/**
 * Pure derivation of badge validity from already-read data, so it can be unit tested offline against recorded fixtures.
 * Rules (concordium-badge/v1): token exists, status Active, card served, sha256(card bytes) == on-chain metadata_hash,
 * and the card carries a badge block naming this token and this owner.
 */
export function deriveBadge(token: string, agent: AgentRecord | null, card: CardFetch | { error: string } | null): BadgeReport {
  const checks: BadgeChecks = { registered: !!agent, active: false, cardServed: null, hashMatchesChain: null, badgeBlockNamesToken: null, ownerMatches: null };
  const base = { token, agent, cardSha256: null as string | null, card: null as BadgeReport['card'], pqKeyHash: null as string | null };
  if (!agent) return { ...base, state: 'invalid', reason: 'token is not registered in <12802,0>', checks };
  checks.active = agent.status === 'Active';
  if (!checks.active) return { ...base, state: 'invalid', reason: `agent status is ${agent.status}`, checks };
  if (!agent.agentUri || !agent.metadataHashHex) return { ...base, state: 'invalid', reason: 'agent has no card URI or no on-chain card hash', checks };
  if (!card || 'error' in card) return { ...base, state: 'unknown', reason: 'agent card could not be fetched: ' + (card && 'error' in card ? card.error : 'not attempted'), checks };
  if (card.status === 429 || card.status >= 500) return { ...base, state: 'unknown', reason: `agent card host answered ${card.status}`, checks };
  checks.cardServed = card.status === 200;
  if (!checks.cardServed) return { ...base, state: 'invalid', reason: `agent card URL answered ${card.status}`, checks };
  const sha = createHash('sha256').update(card.body).digest('hex');
  base.cardSha256 = sha;
  checks.hashMatchesChain = sha === agent.metadataHashHex;
  if (!checks.hashMatchesChain) return { ...base, state: 'invalid', reason: 'card sha256 does not equal the on-chain metadata_hash', checks };
  let json: any;
  try { json = JSON.parse(card.body.toString('utf8')); } catch { return { ...base, state: 'invalid', reason: 'card is not valid JSON', checks }; }
  base.card = { name: typeof json?.name === 'string' ? json.name : undefined, description: typeof json?.description === 'string' ? json.description.slice(0, 280) : undefined };
  const ext = (json?.capabilities?.extensions ?? []).find((e: any) => e?.uri === BADGE_EXTENSION_URI);
  const p = ext?.params;
  checks.badgeBlockNamesToken = !!p && typeof p.tokenAddress === 'string' && p.tokenAddress.endsWith(':' + tokenAddress(token)) ;
  checks.ownerMatches = !!p && typeof p.owner?.account === 'string' && p.owner.account.endsWith(':' + agent.ownerAccount);
  if (!checks.badgeBlockNamesToken) return { ...base, state: 'invalid', reason: 'card has no concordium-badge block naming this token', checks };
  if (!checks.ownerMatches) return { ...base, state: 'invalid', reason: 'card badge owner differs from the on-chain owner', checks };
  return { ...base, state: 'valid', reason: 'registered, active, card hash matches chain, badge block names this token and owner', checks };
}

/** Full read: chain + card + derivation. Any read error yields state 'unknown'. */
let moduleOk: Promise<string> | null = null;
/** G12: the registry instance must run the CIS-8004 module whose schema we embed (CIS8004_MODULE_REF), read from the chain once per process. */
export async function registryModuleRef(): Promise<string> {
  moduleOk ??= (async () => { const i: any = await withRetry(() => getClient().getInstanceInfo(sdk.ContractAddress.create(REGISTRY.index, REGISTRY.subindex)), { label: 'instanceInfo' }); return String(i.sourceModule?.moduleRef ?? i.sourceModule); })().catch(e => { moduleOk = null; throw e; });
  return moduleOk;
}
export async function checkBadge(token: number | bigint | string, o: { fetcher?: CardFetcher; pqKeyMetadataKey?: string; moduleRef?: () => Promise<string> } = {}): Promise<BadgeReport> {
  const tk = String(token);
  let mod: string;
  try { mod = await (o.moduleRef ?? registryModuleRef)(); } catch (e) { return { state: 'unknown', token: tk, reason: 'registry module read failed: ' + safeErr(e), checks: { registered: false, active: false, cardServed: null, hashMatchesChain: null, badgeBlockNamesToken: null, ownerMatches: null }, agent: null, cardSha256: null, card: null, pqKeyHash: null }; }
  if (mod !== CIS8004_MODULE_REF) return { state: 'invalid', token: tk, reason: `the registry <${REGISTRY.index},${REGISTRY.subindex}> runs module ${mod}, not the CIS-8004 module ${CIS8004_MODULE_REF}`, checks: { registered: false, active: false, cardServed: null, hashMatchesChain: null, badgeBlockNamesToken: null, ownerMatches: null }, agent: null, cardSha256: null, card: null, pqKeyHash: null };
  const a = await readAgent(token);
  if (!a.ok) return { state: 'unknown', token: tk, reason: 'registry read failed: ' + a.error, checks: { registered: false, active: false, cardServed: null, hashMatchesChain: null, badgeBlockNamesToken: null, ownerMatches: null }, agent: null, cardSha256: null, card: null, pqKeyHash: null };
  let card: CardFetch | { error: string } | null = null;
  if (a.value?.status === 'Active' && a.value.agentUri) {
    try { card = await (o.fetcher ?? fetchCard)(a.value.agentUri); } catch (e) { card = { error: safeErr(e) }; }
  }
  const rep = deriveBadge(tk, a.value, card);
  if (o.pqKeyMetadataKey && a.value) { const m = await readMetadataValue(token, o.pqKeyMetadataKey); if (m.ok) rep.pqKeyHash = m.value; }
  return rep;
}

/** Days since registration, from the on-chain registered_at timestamp. */
export const registryAgeDays = (a: AgentRecord, now = Date.now()): number => Math.max(0, Math.floor((now - Date.parse(a.registeredAt)) / 86_400_000));
