import * as sdk from '@concordium/web-sdk';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ChainConfig, defaultConfig, loadSecrets } from './config.js';
import { registerSecret } from './redact.js';
import { hd } from './accounts.js';

/**
 * The identity-level secrets that deploying a credential (an escrow account) needs. They are NOT the seed and cannot derive any signing key.
 * A leak lets someone create testnet accounts on this identity; it does not let them move funds from existing accounts.
 * Local development derives them from the seed; the isolated escrow factory reads them from a secret file or variable.
 */
export interface IdentitySecrets {
  identity: number;
  idCredSec: string;
  prfKey: string;
  sigBlinding: string;
  idObject: unknown;
  /** per-credential attribute commitment randomness; throws when the credential number is outside the range the secrets cover */
  attributeRandomness(credNumber: number): Record<string, string>;
}

const attrNames = () => Object.keys(sdk.AttributesKeys).filter(k => isNaN(Number(k)));

export function seedIdentitySecrets(cfg: ChainConfig = defaultConfig()): IdentitySecrets {
  const w = hd(cfg), identity = cfg.factoryIdentity;
  if (!loadSecrets(cfg).idObject) throw new Error('identity object file not found (HANDS_ID_OBJECT); identity secrets are unavailable on this machine');
  const s = {
    identity,
    idCredSec: w.getIdCredSec(0, identity).toString('hex'), prfKey: w.getPrfKey(0, identity).toString('hex'),
    sigBlinding: w.getSignatureBlindingRandomness(0, identity).toString('hex'),
    idObject: loadSecrets(cfg).idObject,
    attributeRandomness: (credNumber: number) => Object.fromEntries(attrNames().map(k => [k, w.getAttributeCommitmentRandomness(0, identity, credNumber, (sdk.AttributesKeys as any)[k]).toString('hex')])),
  };
  registerSecret(s.idCredSec); registerSecret(s.prfKey); registerSecret(s.sigBlinding);
  return s;
}

const FileSchema = z.object({
  identity: z.number().int().nonnegative(), idCredSec: z.string().regex(/^[0-9a-f]+$/), prfKey: z.string().regex(/^[0-9a-f]+$/), sigBlinding: z.string().regex(/^[0-9a-f]+$/),
  idObject: z.unknown(), attributeRandomness: z.record(z.record(z.string().regex(/^[0-9a-f]+$/))),
});
export type IdentitySecretsFile = z.infer<typeof FileSchema>;

/** Serialises the secrets for the credential numbers in [from, to] (used once, to fill the factory's secret file). Never print the result. */
export function exportIdentitySecrets(s: IdentitySecrets, from: number, to: number): IdentitySecretsFile {
  const attributeRandomness: Record<string, Record<string, string>> = {};
  for (let n = from; n <= to; n++) attributeRandomness[String(n)] = s.attributeRandomness(n);
  return { identity: s.identity, idCredSec: s.idCredSec, prfKey: s.prfKey, sigBlinding: s.sigBlinding, idObject: s.idObject, attributeRandomness };
}

export function parseIdentitySecrets(json: string): IdentitySecrets {
  const f = FileSchema.parse(JSON.parse(json));
  registerSecret(f.idCredSec); registerSecret(f.prfKey); registerSecret(f.sigBlinding);
  return {
    identity: f.identity, idCredSec: f.idCredSec, prfKey: f.prfKey, sigBlinding: f.sigBlinding, idObject: f.idObject,
    attributeRandomness: n => { const a = f.attributeRandomness[String(n)]; if (!a) throw new Error(`the identity secrets do not cover credential number ${n}`); return a; },
  };
}

/** Reads QHANDS_IDENTITY_SECRETS_FILE (a path, for example a Render secret file) or QHANDS_IDENTITY_SECRETS (the JSON itself). */
export function loadIdentitySecretsFromEnv(): IdentitySecrets {
  const file = process.env.QHANDS_IDENTITY_SECRETS_FILE, inline = process.env.QHANDS_IDENTITY_SECRETS;
  if (file) return parseIdentitySecrets(readFileSync(file, 'utf8'));
  if (inline) return parseIdentitySecrets(inline);
  throw new Error('QHANDS_IDENTITY_SECRETS_FILE (or QHANDS_IDENTITY_SECRETS) is required on the escrow factory');
}
