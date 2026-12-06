import { run, type Deps } from './run.js';
import { readAnchor, verifyEscrowStructure } from './chain-read.js';

// no key, seed or configuration code is reachable from here: chain-read.ts only talks to a public node
const deps: Deps = {
  fetch: url => fetch(url, { headers: { accept: 'application/json' } }) as never,
  readAnchor: (tx, hex, node) => readAnchor(tx, hex, node),
  verifyEscrow: (account, k, node) => verifyEscrowStructure(account, k, node),
  log: l => console.log(l), err: l => console.error(l),
};
process.exitCode = await run(process.argv.slice(2), deps);
