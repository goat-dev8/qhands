import { run, type Deps } from './run.js';
import { verifyEscrowStructure } from './chain-read.js';
import { nodeChain, type ChainReader, type Network } from './chain.js';
import { realHttp } from './claims.js';

// no key or configuration code is reachable from here: chain-read.ts and chain.ts only talk to a public node and public REST endpoints
const readers = new Map<string, ChainReader>();
const chain = (network: Network, grpc?: string) => { const k = `${network}|${grpc ?? ''}`; if (!readers.has(k)) readers.set(k, nodeChain({ network, grpc })); return readers.get(k)!; };
const deps: Deps = {
  fetch: url => fetch(url, { headers: { accept: 'application/json' } }) as never,
  // anchors are read through the chain reader, so a rate-limited or unreachable node falls back to wallet-proxy REST
  readAnchor: async (tx, hex, node) => { const t = await chain('testnet', node).tx(tx); return { found: t.found && t.ok && t.dataHex !== null, matches: !!t.dataHex && t.dataHex === hex.toLowerCase(), blockHash: t.blockHash ?? undefined }; },
  verifyEscrow: (account, k, node, version) => verifyEscrowStructure(account, k, node, version as 1 | 2 | 3 | undefined),
  log: l => console.log(l), err: l => console.error(l),
  http: realHttp(), chain,
};
process.exitCode = await run(process.argv.slice(2), deps);
// gRPC keeps sockets open; the result is final once run() returns
setTimeout(() => process.exit(), 50).unref();
