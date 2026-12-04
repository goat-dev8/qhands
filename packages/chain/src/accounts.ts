import * as sdk from '@concordium/web-sdk';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getClient, withRetry, sleep } from './client.js';
import { ChainConfig, defaultConfig, ensureDir, loadSecrets } from './config.js';
import { ChainError, registerSecret } from './redact.js';
import type { EdKey } from './keys.js';

export const MAX_CRED_NUMBER = 200; // 0..200 accepted by the node, 201 rejected (FEAS H3)
export const MIN_FREE_CREDENTIALS = 10;

export class CredentialIndexExhausted extends Error {
  constructor(public remaining: number) {
    super(`Only ${remaining} credential indexes left on the factory identity (minimum ${MIN_FREE_CREDENTIALS}). Add a second factory identity before creating more accounts.`);
    this.name = 'CredentialIndexExhausted';
  }
}

let hdw: sdk.ConcordiumHdWallet | undefined;
/** Hosted services (QHANDS_HOSTED=1) never hold the seed: every key comes from an environment variable, see accountKeyHex. */
export const isHosted = () => process.env.QHANDS_HOSTED === '1';
export function hd(cfg?: ChainConfig): sdk.ConcordiumHdWallet {
  if (isHosted()) throw new Error('this hosted service does not hold the seed; the key it needs was not provided as an environment variable');
  return (hdw ??= sdk.ConcordiumHdWallet.fromHex(loadSecrets(cfg).seedHex, 'Testnet'));
}

/**
 * Signing key (hex) of account credential `cred` of the factory identity. A role key can be supplied as QHANDS_CRED_KEY_<cred> (identity 0 only),
 * which is how hosted services get exactly the role keys they need. Without it the key is derived from the seed (local development).
 */
export function accountKeyHex(identity: number, cred: number, cfg?: ChainConfig): string {
  const e = identity === 0 ? process.env[`QHANDS_CRED_KEY_${cred}`] : undefined;
  if (e) { if (!/^[0-9a-fA-F]{64}$/.test(e)) throw new Error(`QHANDS_CRED_KEY_${cred} must be 64 hex characters`); registerSecret(e); return e.toLowerCase(); }
  return hd(cfg).getAccountSigningKey(0, identity, cred).toString('hex');
}

let cpCache: Awaited<ReturnType<ReturnType<typeof getClient>['getCryptographicParameters']>> | undefined;
async function cryptoParams() { return (cpCache ??= await withRetry(() => getClient().getCryptographicParameters(), { label: 'cryptoParams' })); }

export async function addressForCredNumber(identity: number, credNumber: number): Promise<{ address: string; credId: string }> {
  // role accounts of a hosted service: the (public) address is configured as QHANDS_CRED_ADDR_<cred>
  const fixed = identity === 0 ? process.env[`QHANDS_CRED_ADDR_${credNumber}`] : undefined;
  if (fixed) return { address: fixed, credId: '' };
  const cp = await cryptoParams();
  const credId = hd().getCredentialId(0, identity, credNumber, cp).toString('hex');
  return { credId, address: sdk.getAccountAddress(credId).address };
}

export async function accountExists(address: string): Promise<boolean> {
  try { await getClient().getAccountInfo(sdk.AccountAddress.fromBase58(address)); return true; }
  catch (e) {
    const code = String((e as { code?: unknown })?.code ?? '');
    if (code === 'NOT_FOUND' || /not found|unknown/i.test(String((e as Error)?.message))) return false;
    throw new ChainError(e);
  }
}

interface IndexFile { identity: number; used: number[]; checked?: number[]; scannedAt?: string }

/**
 * Credential-index allocator for the factory identity. 201 credentials per identity (0..200).
 * The used set is persisted, and on first use is seeded by scanning the chain, because earlier labs used some indexes.
 * The scan is throttled (the node answers 429 under bursts) and resumable.
 */
export class CredentialIndexAllocator {
  private file: string;
  constructor(private cfg: ChainConfig = defaultConfig(), private startAt = 20) {
    this.file = resolve(ensureDir(cfg.dataDir), 'cred-index.json');
  }
  private load(): IndexFile {
    if (existsSync(this.file)) return JSON.parse(readFileSync(this.file, 'utf8'));
    return { identity: this.cfg.factoryIdentity, used: [] };
  }
  private save(f: IndexFile) { writeFileSync(this.file, JSON.stringify(f, null, 1)); }

  /** Reads the chain for every index 0..200 and records which are taken. Resumable. */
  async scanChain(): Promise<IndexFile> {
    const f = this.load();
    const used = new Set(f.used), checked = new Set(f.checked ?? []);
    const persist = (done: boolean) => this.save({ identity: this.cfg.factoryIdentity, used: [...used].sort((a, b) => a - b), checked: [...checked].sort((a, b) => a - b), ...(done ? { scannedAt: new Date().toISOString() } : {}) });
    for (let n = 0; n <= MAX_CRED_NUMBER; n++) {
      if (used.has(n) || checked.has(n)) continue;
      const { address } = await addressForCredNumber(this.cfg.factoryIdentity, n);
      if (await withRetry(() => accountExists(address), { label: 'scan', tries: 6, baseMs: 2000 })) used.add(n); else checked.add(n);
      await sleep(150);
      if (n % 20 === 19) persist(false);
    }
    persist(true);
    return this.load();
  }

  async remaining(): Promise<number> {
    let f = this.load();
    if (!f.scannedAt) f = await this.scanChain();
    return MAX_CRED_NUMBER + 1 - f.used.length;
  }

  /** Returns a free credential number and marks it used (persisted before it is returned). */
  async allocate(): Promise<number> {
    let f = this.load();
    if (!f.scannedAt) f = await this.scanChain();
    const remaining = MAX_CRED_NUMBER + 1 - f.used.length;
    if (remaining < MIN_FREE_CREDENTIALS) throw new CredentialIndexExhausted(remaining);
    const used = new Set(f.used);
    for (let n = this.startAt; n <= MAX_CRED_NUMBER; n++) {
      if (used.has(n)) continue;
      const { address } = await addressForCredNumber(this.cfg.factoryIdentity, n);
      if (await withRetry(() => accountExists(address), { label: 'alloc', tries: 6, baseMs: 2000 })) { used.add(n); continue; }
      used.add(n);
      this.save({ ...f, used: [...used].sort((x, y) => x - y) });
      return n;
    }
    this.save({ ...f, used: [...used].sort((x, y) => x - y) });
    throw new CredentialIndexExhausted(0);
  }
}

export interface CreatedAccount { address: string; credId: string; credNumber: number; identity: number; txHash: string; ms: number }

/**
 * Creates a native account whose key set is fixed in the credential deployment itself.
 * Costs 0 CCD (FEAS H3). `keys` are all required to sign the deployment.
 */
export async function createAccount(o: { credNumber: number; keys: EdKey[]; threshold: number; identity?: number; cfg?: ChainConfig }): Promise<CreatedAccount> {
  const cfg = o.cfg ?? defaultConfig();
  const identity = o.identity ?? cfg.factoryIdentity;
  if (o.threshold < 1 || o.threshold > o.keys.length) throw new Error('invalid threshold');
  const client = getClient();
  const cp = await cryptoParams();
  const ips = await withRetry(async () => { const r = await fetch('https://wallet-proxy.testnet.concordium.com/v1/ip_info'); if (!r.ok) throw new Error('ip_info ' + r.status); return r.json() as Promise<any[]>; }, { label: 'ip_info' });
  const ip = ips.find(x => x.ipInfo.ipIdentity === 0);
  if (!ip) throw new Error('identity provider 0 not found');
  const w = hd(cfg);
  const attributeRandomness = Object.fromEntries(
    Object.keys(sdk.AttributesKeys).filter(k => isNaN(Number(k))).map(k => [k, w.getAttributeCommitmentRandomness(0, identity, o.credNumber, (sdk.AttributesKeys as any)[k]).toString('hex')]),
  );
  const expiry = sdk.TransactionExpiry.futureMinutes(10);
  const t0 = Date.now();
  const payload = sdk.createCredentialPayloadNoSeed({
    ipInfo: ip.ipInfo, globalContext: cp, arsInfos: ip.arsInfos, idObject: loadSecrets(cfg).idObject as any, revealedAttributes: [], credNumber: o.credNumber,
    idCredSec: w.getIdCredSec(0, identity).toString('hex'), prfKey: w.getPrfKey(0, identity).toString('hex'),
    sigRetrievelRandomness: w.getSignatureBlindingRandomness(0, identity).toString('hex'),
    credentialPublicKeys: { keys: Object.fromEntries(o.keys.map((k, i) => [i, { schemeId: 'Ed25519', verifyKey: k.publicKey }])), threshold: o.threshold },
    attributeRandomness,
  } as any, expiry);
  const sigs: string[] = [];
  for (const k of o.keys) sigs.push(await sdk.signCredentialTransaction(payload, k.signingKey));
  const address = sdk.getAccountAddress(payload.unsignedCdi.credId).address;
  try {
    const h = await client.sendCredentialDeploymentTransaction(sdk.serializeCredentialDeploymentPayload(sigs, payload), expiry);
    await client.waitForTransactionFinalization(h, 150_000);
    return { address, credId: payload.unsignedCdi.credId, credNumber: o.credNumber, identity, txHash: h.toString(), ms: Date.now() - t0 };
  } catch (e) { throw new ChainError(e); }
}

/** Reads the credential key set back from the chain (what the node actually holds). */
export async function readKeyStructure(address: string) {
  const ai = await withRetry(() => getClient().getAccountInfo(sdk.AccountAddress.fromBase58(address)), { label: 'accountInfo' });
  const cred: any = Object.values(ai.accountCredentials)[0];
  const c = cred.value.contents;
  return {
    accountThreshold: ai.accountThreshold as number,
    credentialThreshold: c.credentialPublicKeys.threshold as number,
    keyIndexes: Object.keys(c.credentialPublicKeys.keys).map(Number).sort((a, b) => a - b),
    keys: Object.fromEntries(Object.entries(c.credentialPublicKeys.keys).map(([i, k]: [string, any]) => [Number(i), k.verifyKey as string])),
    ccdMicro: ai.accountAmount.microCcdAmount.toString(),
  };
}

import { KeySigner, localKeySigner } from './keys.js';
/** Signer for a seed-derived single-key account of the factory identity (account key index 0). */
export function seedKeySigner(identity: number, credNumber: number, cfg?: ChainConfig): KeySigner {
  return localKeySigner(0, accountKeyHex(identity, credNumber, cfg));
}
