import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { generateHybridKeys, generateHistoryKeys, type HybridKeys } from '@qhands/receipt';

const toHex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const fromHex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));

/** The service's receipt signing keys (Ed25519 + ML-DSA-65). Stored in a git-ignored *.private.json file. */
export function loadOrCreateServiceKeys(file: string): HybridKeys {
  if (existsSync(file)) {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return { ed25519: { secretKey: fromHex(j.ed.sk), publicKey: fromHex(j.ed.pk) }, mldsa65: { secretKey: fromHex(j.pq.sk), publicKey: fromHex(j.pq.pk) } };
  }
  const k = generateHybridKeys();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ed: { sk: toHex(k.ed25519.secretKey), pk: toHex(k.ed25519.publicKey) }, pq: { sk: toHex(k.mldsa65.secretKey), pk: toHex(k.mldsa65.publicKey) } }));
  return k;
}

/** The SLH-DSA key of the daily history root (Q3). Git-ignored private file. */
export function loadOrCreateHistoryKeys(file: string): { secretKey: Uint8Array; publicKey: Uint8Array } {
  if (existsSync(file)) { const j = JSON.parse(readFileSync(file, 'utf8')); return { secretKey: fromHex(j.sk), publicKey: fromHex(j.pk) }; }
  const k = generateHistoryKeys(); mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ alg: 'SLH-DSA-SHA2-128s', sk: toHex(k.secretKey), pk: toHex(k.publicKey) }));
  return k;
}
