// Records REAL read-only responses of the official registry <12802,0> (invokeContract dry-runs only, no writes) as offline test fixtures.
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { getClient, safeErr } from '@qhands/chain';
const MOD = '0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb';
const c = getClient();
try {
  const s = await c.getEmbeddedSchema(sdk.ModuleReference.fromHexString(MOD));
  writeFileSync('packages/chain/src/cis8004-schema.ts', `// Embedded schema of module ${MOD} (CIS-8004), recorded from the chain. Version ${(s as any).version}.\nexport const CIS8004_MODULE_REF = '${MOD}';\nexport const CIS8004_SCHEMA_VERSION = ${(s as any).version === undefined ? 'undefined' : (s as any).version};\nexport const CIS8004_SCHEMA_B64 = '${Buffer.from(s!.buffer).toString('base64')}';\n`);
  const CN = sdk.ContractName.fromStringUnchecked('CIS-8004');
  const out: any = { recordedAt: new Date().toISOString(), registry: '<12802,0>', moduleRef: MOD, tokens: {} };
  for (const tok of [1, 8, 99999]) {
    const idb = Buffer.alloc(8); idb.writeBigUInt64LE(BigInt(tok));
    const param = sdk.serializeUpdateContractParameters(CN, sdk.EntrypointName.fromStringUnchecked('agentOf'), idb.toString('hex'), s!.buffer, (s as any).version);
    const r: any = await c.invokeContract({ contract: sdk.ContractAddress.create(12802, 0), method: sdk.ReceiveName.fromStringUnchecked('CIS-8004.agentOf'), parameter: param });
    const rv = Buffer.from(r.returnValue.buffer);
    const decoded: any = sdk.deserializeReceiveReturnValue(r.returnValue.buffer, s!.buffer, CN, sdk.EntrypointName.fromStringUnchecked('agentOf'), (s as any).version);
    const entry: any = { tokenId: tok, returnValueHex: rv.toString('hex') };
    // Card bodies are NOT recorded: the badge tests build synthetic cards whose hash they compute themselves.
    out.tokens[tok] = entry;
  }
  writeFileSync('packages/chain/test/fixtures/registry-agentOf.json', JSON.stringify(out, null, 1));
  console.log('recorded', Object.keys(out.tokens).join(','), Object.fromEntries(Object.entries(out.tokens).map(([k, v]: any) => [k, v.card?.status ?? 'n/a'])));
} catch (e) { console.log('FAILED', safeErr(e)); }
process.exit(0);
