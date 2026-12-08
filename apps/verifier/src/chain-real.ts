import { readKeyStructure, getAccountState, transferDigest, verifyEscrowPayload, readTransfer } from '@qhands/chain';
import type { ChainView } from './core.js';

export function createRealChainView(): ChainView {
  return {
    readEscrowStructure: async a => { const s = await readKeyStructure(a); return { credentialThreshold: s.credentialThreshold, keyIndexes: s.keyIndexes, keys: s.keys }; },
    eudemoBalanceMicro: async a => (await getAccountState(a)).eudemoMicro,
    transferDigest,
    verifyEscrowPayload: (prep, exp) => verifyEscrowPayload(prep, exp),
    readTransfer: async h => { const r = await readTransfer(h); return { ok: r.ok, transfers: r.transfers }; },
  };
}
