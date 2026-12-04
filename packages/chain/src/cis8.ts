/**
 * CIS-8 external key binding (registry <12801,0> on testnet) and its link to a CIS-8004 agent token (`setExternalReference`).
 * Spec: https://proposals.concordium.com/CIS/cis-8.html and cis-8004.html. Everything here is byte-exact to those texts:
 *  - ExternalKeyId = String namespace, String key_type, Bytestring public_key (String/Bytestring = u32 LE length + bytes)
 *  - canonical message = "CIS-8/v1/canonical"(18) | concordium account(32) | CIS-8 contract (u64 index, u64 subindex LE) | genesis hash(32)
 *                        | String external_namespace | ExternalKeyId | String proof_scheme
 *  - ethereum-personal-sign = secp256k1 over keccak256("\x19Ethereum Signed Message:\n" + len + message), signature r|s|v (65 B)
 * The binding proves that the Concordium account (the agent token's owner) controls the external key. The contract verifies the
 * signature on chain. Readers resolve it with `ownerOfKey`, which is how a request signed by the EVM key is tied to the token.
 */
import * as sdk from '@concordium/web-sdk';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { getClient, withRetry } from './client.js';
import { safeErr } from './redact.js';

export const CIS8 = { index: 12801n, subindex: 0n } as const;
export const EVM_NAMESPACE = 'eip155:1';
export const EVM_KEY_TYPE = 'secp256k1-compressed';
export const EVM_PROOF_SCHEME = 'ethereum-personal-sign';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([u32(b.length), b]); };
const bytes = (b: Uint8Array) => Buffer.concat([u32(b.length), Buffer.from(b)]);
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

export interface EvmKey { secretKeyHex: string; publicKeyCompressedHex: string; address: string }

/** Ethereum address of a secp256k1 public key (last 20 bytes of keccak256 of the 64-byte uncompressed key). */
export function evmAddress(publicKey: Uint8Array): string {
  const unc = secp256k1.Point.fromBytes(publicKey).toBytes(false).subarray(1);
  const h = keccak_256(unc).subarray(12);
  return '0x' + hex(h);
}
export function newEvmKey(): EvmKey {
  const sk = secp256k1.utils.randomSecretKey(); const pk = secp256k1.getPublicKey(sk, true);
  return { secretKeyHex: hex(sk), publicKeyCompressedHex: hex(pk), address: evmAddress(pk) };
}

export const externalKeyId = (publicKeyCompressedHex: string, namespace = EVM_NAMESPACE, keyType = EVM_KEY_TYPE) =>
  Buffer.concat([str(namespace), str(keyType), bytes(Buffer.from(publicKeyCompressedHex, 'hex'))]);

/** The canonical message of CIS-8 section "Canonical signed message". */
export function cis8CanonicalMessage(o: { account: string; genesisHashHex: string; publicKeyCompressedHex: string; namespace?: string; keyType?: string; scheme?: string; contract?: { index: bigint; subindex: bigint } }): Buffer {
  const c = o.contract ?? CIS8;
  return Buffer.concat([
    Buffer.from('CIS-8/v1/canonical', 'ascii'),
    Buffer.from(sdk.AccountAddress.fromBase58(o.account).decodedAddress),
    u64(c.index), u64(c.subindex),
    Buffer.from(o.genesisHashHex, 'hex'),
    str(o.namespace ?? EVM_NAMESPACE),
    externalKeyId(o.publicKeyCompressedHex, o.namespace, o.keyType),
    str(o.scheme ?? EVM_PROOF_SCHEME),
  ]);
}

const personalHash = (m: Uint8Array) => keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${m.length}`, 'utf8'), Buffer.from(m)]));

/** EIP-191 personal_sign of `message` with the key. Returns 65 bytes r|s|v (v = 27 + recovery id). */
export function evmPersonalSign(message: Uint8Array, secretKeyHex: string, vOffset = 27): Buffer {
  const rec = secp256k1.sign(personalHash(message), Buffer.from(secretKeyHex, 'hex'), { prehash: false, format: 'recovered' });
  return Buffer.concat([Buffer.from(rec.subarray(1)), Buffer.from([rec[0]! + vOffset])]);
}
/** Recovers the signer's compressed public key (hex) of a personal_sign signature, or null. */
export function evmRecover(message: Uint8Array, sig65: Uint8Array): string | null {
  try {
    const v = sig65[64]!; const rec = v >= 27 ? v - 27 : v;
    const pk = secp256k1.recoverPublicKey(Buffer.concat([Buffer.from([rec]), Buffer.from(sig65.subarray(0, 64))]), personalHash(message), { prehash: false });
    return hex(pk);
  } catch { return null; }
}
export const evmVerify = (message: Uint8Array, sig65Hex: string, publicKeyCompressedHex: string): boolean => evmRecover(message, Buffer.from(sig65Hex, 'hex')) === publicKeyCompressedHex.toLowerCase();

/** RegisterExternalKeyParam = ExternalKeyId, Proof(String scheme, Bytestring signature), u32 metadata count, metadata entries (String key, String value). */
export function registerExternalKeyParam(o: { publicKeyCompressedHex: string; signature: Uint8Array; metadata?: Record<string, string> }): Buffer {
  const md = Object.entries(o.metadata ?? {});
  return Buffer.concat([externalKeyId(o.publicKeyCompressedHex), str(EVM_PROOF_SCHEME), bytes(o.signature), u32(md.length), ...md.flatMap(([k, v]) => [str(k), str(v)])]);
}
/** CIS-8004 setExternalReference(token_id, Some(ExternalReference{ contract, kind Cis8 (0) , ExternalKeyId })). token_id = u8 length 8 + u64 LE. */
export function setExternalReferenceParam(token: string | bigint, publicKeyCompressedHex: string): Buffer {
  return Buffer.concat([Buffer.from([8]), u64(BigInt(token)), Buffer.from([1]), u64(CIS8.index), u64(CIS8.subindex), Buffer.from([0]), externalKeyId(publicKeyCompressedHex)]);
}

export async function genesisHashHex(): Promise<string> { return String((await withRetry(() => getClient().getConsensusStatus(), { label: 'consensusStatus' })).genesisBlock); }

export interface ExternalKeyRegistration { owner: string; namespace: string; keyType: string; publicKeyHex: string; proofScheme: string; metadata: Record<string, string>; status: 'Active' | 'Revoked'; lastUpdatedMs: number }
function parseRegistration(b: Buffer): ExternalKeyRegistration | null {
  if (b[0] !== 1) return null;
  let p = 1; const rd = (n: number) => { const s = b.subarray(p, p + n); p += n; return s; };
  const rs = () => { const n = rd(4).readUInt32LE(); return rd(n).toString('utf8'); };
  const owner = sdk.AccountAddress.fromBuffer(rd(32) as any).address;
  const namespace = rs(), keyType = rs(); const publicKeyHex = rd(rd(4).readUInt32LE()).toString('hex'); const proofScheme = rs();
  const m = rd(4).readUInt32LE(); const metadata: Record<string, string> = {}; for (let i = 0; i < m; i++) { const k = rs(); metadata[k] = rs(); }
  const status = rd(1)[0] === 0 ? 'Active' : 'Revoked'; const lastUpdatedMs = Number(rd(8).readBigUInt64LE());
  return { owner, namespace, keyType, publicKeyHex, proofScheme, metadata, status, lastUpdatedMs };
}

export type CisRead<T> = { ok: true; value: T } | { ok: false; unknown: true; error: string };
/** CIS-8.ownerOfKey, read from the last finalized block. `null` value = no such binding. A read error is `unknown`, never "not bound". */
export async function readExternalKey(publicKeyCompressedHex: string): Promise<CisRead<ExternalKeyRegistration | null>> {
  try {
    const r: any = await withRetry(() => getClient().invokeContract({ contract: sdk.ContractAddress.create(CIS8.index, CIS8.subindex), method: sdk.ReceiveName.fromStringUnchecked('CIS-8.ownerOfKey'), parameter: sdk.Parameter.fromBuffer(externalKeyId(publicKeyCompressedHex) as any) }), { label: 'ownerOfKey' });
    if (r.tag !== 'success') return { ok: false, unknown: true, error: 'ownerOfKey did not succeed' };
    return { ok: true, value: parseRegistration(Buffer.from(r.returnValue?.buffer ?? [])) };
  } catch (e) { return { ok: false, unknown: true, error: safeErr(e) }; }
}
