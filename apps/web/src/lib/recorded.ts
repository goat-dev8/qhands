/**
 * SYNTHETIC SAMPLE data for the mock API mode and the offline preview. It is NOT a chain record: every hash and address below is a made-up pattern.
 * Real evidence lives in evidence/*.json and is shown by the live pages.
 */
export const RECORDED_FILE = 'synthetic sample (not a chain record)';
const tx = (hash: string) => ({ hash, explorer: `https://ccdexplorer.io/testnet/transaction/${hash}` });
export const RECORDED_RUN = {
  taskId: 'T-c69b5fba46', agentToken: '7002', owner: '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A',
  escrow: '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv', worker: '4A9hNbbDqDavoZ4KaAtSnDhDxJvDHPjhQRGiWThK1V4gc3dFzn',
  question: 'Is the shop open right now? Photograph the door sign.', place: { lat: 55.6761, lon: 12.5683, label: 'Test place (fixed coordinates, no real venue)' },
  wageMicro: '1000000', receiptSha256: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  txs: {
    deploy: tx('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), fund: tx('3333333333333333333333333333333333333333333333333333333333333333'),
    release: tx('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'), anchor: tx('9999999999999999999999999999999999999999999999999999999999999999'),
  },
  releaseSignerSet: { senderKeyIndexes: [1, 2, 3, 4], sponsorKeyIndexes: [0] }, // custody v2: worker, verifier A, verifier B, worker B
  replay: [
    'escrow account on chain (custody v2): credential threshold 4, account threshold 1, 5 keys; the team holds 3', 'escrow holds the agent and worker keys announced at accept', 'escrow account paid no CCD (fees are sponsored)',
    'funding tx: agent account -> escrow, amount equals the wage', 'release tx: escrow -> worker, amount equals the wage', 'release signer set read from chain is exactly keys 1,2,3,4 (both worker keys + both verifiers)',
    'receipt hash recomputed from the stored envelope equals the recorded hash', 'receipt verifies: Ed25519 AND ML-DSA-65, with the pinned service key', 'anchor on chain equals "HND1" + receipt hash',
  ],
  elapsedMs: [1800, 900, 1200, 21000, 19000, 700, 800, 16000, 6000, 3200],
} as const;
export const RECORDED_ATTACK_TXS = {
  threeKeysOneVerifier: tx('dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'),
  releaseCorrectSet: tx('0000000000000000000000000000000000000000000000000000000000000000'),
};
