import { readKeyStructure, getAccountState, transferDigest, verifyEscrowPayload } from '@qhands/chain';
import type { ChainView } from './core.js';

export function createRealChainView(): ChainView {
  return {
    readEscrowStructure: async a => { const s = await readKeyStructure(a); return { credentialThreshold: s.credentialThreshold, keyIndexes: s.keyIndexes, keys: s.keys }; },
    eudemoBalanceMicro: async a => (await getAccountState(a)).eudemoMicro,
    transferDigest,
    verifyEscrowPayload: (prep, exp) => verifyEscrowPayload(prep, exp),
  };
}
