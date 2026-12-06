import { run, type Deps } from './run.js';
import { readAnchor, verifyEscrowStructure } from './chain-read.js';

// no key, seed or configuration code is reachable from here: chain-read.ts only talks to a public node
const deps: Deps = {
  fetch: url => fetch(url, { headers: { accept: 'application/json' } }) as never,
  readAnchor: (tx, hex, node) => readAnchor(tx, hex, node),
  verifyEscrow: (account, k, node, version) => verifyEscrowStructure(account, k, node, version as 1 | 2 | 3 | undefined),
  log: l => console.log(l), err: l => console.error(l),
};
process.exitCode = await run(process.argv.slice(2), deps);
