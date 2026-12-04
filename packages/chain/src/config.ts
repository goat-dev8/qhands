import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseDotenv } from 'dotenv';
import { mnemonicToSeedSync } from '@scure/bip39';
import { registerSecret } from './redact.js';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '../../..');

export const TESTNET = { host: 'grpc.testnet.concordium.com', port: 20000 } as const;
export const EXPLORER_TX = (hash: string) => `https://ccdexplorer.io/testnet/transaction/${hash}`;

/** The single secret source for QHands. Owner: gowe. The seed lives under the key `seed`. Never printed, logged or committed. */
export const GOWE_ENV = 'D:/route/concordium/gowe/.env.gowe.txt';
/** Identity object recovered from the identity provider with the seed (see scripts/recover-identity.ts). Not a secret key, but private. */
export const GOWE_ID_OBJECT = 'D:/route/concordium/gowe/idobj0.private.json';
/** Another project's secrets file. QHands must never read it. */
const FORBIDDEN = [/[\\/]concordium[\\/]\.env$/i];

export interface ChainConfig {
  envPath: string;
  idObjectPath: string;
  dataDir: string;
  factoryIdentity: number;
  sponsorIdentity: number;
  sponsorCred: number;
  budgetConfigPath: string;
}

/** Defaults point at the lab files on this machine. Every path can be overridden by environment variable. */
export function defaultConfig(): ChainConfig {
  return {
    envPath: process.env.HANDS_ENV_PATH ?? GOWE_ENV,
    idObjectPath: process.env.HANDS_ID_OBJECT ?? GOWE_ID_OBJECT,
    dataDir: process.env.HANDS_DATA_DIR ?? resolve(REPO_ROOT, 'data/gowe'),
    factoryIdentity: Number(process.env.HANDS_FACTORY_IDENTITY ?? 0),
    sponsorIdentity: Number(process.env.HANDS_SPONSOR_IDENTITY ?? 0),
    sponsorCred: Number(process.env.HANDS_SPONSOR_CRED ?? 1),
    budgetConfigPath: process.env.HANDS_BUDGET_CONFIG ?? resolve(REPO_ROOT, 'config/sponsor-budget.json'),
  };
}

export function ensureDir(p: string): string { if (!existsSync(p)) mkdirSync(p, { recursive: true }); return p; }

export interface Secrets {
  seedHex: string;
  idObject: unknown;
}

let cached: Secrets | undefined;
/** Reads the seed phrase from the .env file and the identity object. Never logs. Registers values for redaction. */
export function loadSecrets(cfg: ChainConfig = defaultConfig()): Secrets {
  if (cached) return cached;
  if (FORBIDDEN.some(r => r.test(cfg.envPath) || r.test(cfg.idObjectPath))) throw new Error('QHands must read only its own seed file (see GOWE_ENV)');
  const env = parseDotenv(readFileSync(cfg.envPath, 'utf8'));
  const phrase = env.seed ?? env.seed_phrase ?? env.SEED_PHRASE;
  if (!phrase) throw new Error('seed variable missing in the gowe env file');
  registerSecret(phrase);
  const seedHex = Buffer.from(mnemonicToSeedSync(phrase)).toString('hex');
  registerSecret(seedHex);
  // The identity object is only needed to deploy credentials (escrow accounts); role keys derive from the seed alone.
  const idRaw = existsSync(cfg.idObjectPath) ? JSON.parse(readFileSync(cfg.idObjectPath, 'utf8')) : null;
  cached = { seedHex, idObject: idRaw ? (idRaw.value ?? idRaw) : null };
  return cached;
}

/** Reads one extra value (for example GITHUB_TOKEN) from the gowe env file. Registered for redaction; never log it. */
export function readGoweEnv(key: string, cfg: ChainConfig = defaultConfig()): string | undefined {
  if (FORBIDDEN.some(r => r.test(cfg.envPath))) throw new Error('QHands must read only its own seed file (see GOWE_ENV)');
  const v = parseDotenv(readFileSync(cfg.envPath, 'utf8'))[key];
  registerSecret(v);
  return v;
}

/** All key/value pairs of the gowe env file, for the secret scan only (values are registered for redaction). */
export function readGoweEnvAll(cfg: ChainConfig = defaultConfig()): Record<string, string> {
  if (FORBIDDEN.some(r => r.test(cfg.envPath))) throw new Error('QHands must read only its own seed file (see GOWE_ENV)');
  const all = parseDotenv(readFileSync(cfg.envPath, 'utf8'));
  for (const v of Object.values(all)) registerSecret(v);
  return all;
}
