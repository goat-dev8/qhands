import { envelopeHash, hybridVerifyDetailed, type HybridEnvelope, type HybridVerdict } from '@qhands/receipt';

export interface BrowserReceiptCheck { verdict: HybridVerdict; recomputedHash: string; hashMatchesRecorded: boolean | null; matchesAnchor: boolean | null; bogus: { tested: string; matches: boolean } }

/** Verifies a hybrid receipt in the browser: both signatures, the envelope hash, and the on-chain anchor value. Nothing is sent anywhere. */
export function checkReceipt(env: HybridEnvelope, o: { pinnedPqKeyHash?: string; recordedHash?: string | null; anchoredData?: string | null }): BrowserReceiptCheck {
  const verdict = hybridVerifyDetailed(env, o.pinnedPqKeyHash ? { mldsa65PkSha256: o.pinnedPqKeyHash } : undefined);
  const recomputedHash = envelopeHash(env);
  const bogus = '484e4431' + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
  return {
    verdict, recomputedHash,
    hashMatchesRecorded: o.recordedHash ? o.recordedHash.toLowerCase() === recomputedHash : null,
    matchesAnchor: o.anchoredData ? o.anchoredData.toLowerCase() === '484e4431' + recomputedHash : null,
    bogus: { tested: bogus, matches: !!o.anchoredData && o.anchoredData.toLowerCase() === bogus },
  };
}
export const compareHash = (candidate: string, anchoredData?: string | null): { matches: boolean | null; normalized: string } => {
  const n = candidate.trim().toLowerCase().replace(/^0x/, '').replace(/^484e4431/, '');
  if (!/^[0-9a-f]{64}$/.test(n)) return { matches: null, normalized: n };
  return { matches: anchoredData ? anchoredData.toLowerCase() === '484e4431' + n : null, normalized: n };
};
