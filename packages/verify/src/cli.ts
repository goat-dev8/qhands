import { run, type Deps } from './run.js';

const deps: Deps = {
  fetch: url => fetch(url, { headers: { accept: 'application/json' } }) as never,
  // the chain code (and the Concordium SDK) is loaded only when a chain check is asked for
  readAnchor: async (tx, hex) => { const { readAnchor } = await import('@qhands/chain'); return readAnchor(tx, hex); },
  verifyEscrow: async (account, k) => { const { verifyEscrowStructure } = await import('@qhands/chain'); return verifyEscrowStructure(account, k as never) as never; },
  log: l => console.log(l), err: l => console.error(l),
};
process.exitCode = await run(process.argv.slice(2), deps);
