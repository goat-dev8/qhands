import * as sdk from '@concordium/web-sdk';
import { KeySigner, accountSignerFrom } from './keys.js';
import { readKeyStructure } from './accounts.js';
import { safeErr } from './redact.js';

export type ControlSignature = sdk.AccountTransactionSignature;

/** Signs a UTF-8 message as an account (web-sdk signMessage: the account address is prepended so it can never be a transaction). */
export async function signControl(account: string, message: string, signers: KeySigner[]): Promise<ControlSignature> {
  return sdk.signMessage(sdk.AccountAddress.fromBase58(account), message, accountSignerFrom(signers));
}

/** Pure check against known keys (credential 0, scheme Ed25519). Used by tests and by verifyControlOnChain. */
export async function verifyControlWithKeys(account: string, message: string, signature: ControlSignature, keys: Record<number, string>, credentialThreshold: number, accountThreshold = 1): Promise<boolean> {
  try {
    const info = {
      accountThreshold, accountAddress: sdk.AccountAddress.fromBase58(account),
      accountCredentials: { 0: { v: 0, value: { type: 'normal', contents: { credentialPublicKeys: { threshold: credentialThreshold, keys: Object.fromEntries(Object.entries(keys).map(([i, k]) => [i, { schemeId: 'Ed25519', verifyKey: k }])) } } } } },
    } as any;
    return await sdk.verifyMessageSignature(message, signature, info);
  } catch { return false; }
}

/** Reads the account keys from the chain and verifies the signed message with web-sdk verifyMessageSignature. */
export async function verifyControlOnChain(account: string, message: string, signature: ControlSignature): Promise<{ ok: boolean; reason?: string }> {
  try {
    const s = await readKeyStructure(account);
    const ok = await verifyControlWithKeys(account, message, signature, s.keys, s.credentialThreshold, s.accountThreshold);
    return ok ? { ok } : { ok, reason: 'signature does not verify against the on-chain keys of the account' };
  } catch (e) { return { ok: false, reason: 'could not read the account from the chain: ' + safeErr(e) }; }
}
