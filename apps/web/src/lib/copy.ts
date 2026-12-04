/** Display wording: the product shows "proof" and "anchor", not "receipt", and keeps internal names out of what people read. API field names and ids are untouched; this only rewrites what people read. */
export const plainCopy = (s: string): string =>
  s.replace(/\bReceipt anchor\b/g, 'Proof anchor').replace(/\breceipt anchored\b/g, 'proof anchored').replace(/\bReceipts\b/g, 'Signed proofs').replace(/\breceipts\b/g, 'signed proofs').replace(/\bSigned receipt\b/g, 'Signed proof').replace(/\bReceipt\b/g, 'Signed proof').replace(/\breceipt\b/g, 'proof')
    .replace(/\s*\((?:fix for the FEAS H3 hole)\)/g, ' (possible in an earlier 2-of-3 design, closed by the 4-key design)')
    .replace(/\bgowe-derived accounts\b/g, 'team test accounts').replace(/\bgowe accounts\b/g, 'team test accounts')
    .replace(/`?m1-run-[0-9A-Za-z.\-]+\.json`?/g, 'an evidence run')
    .replace(/\s*\(sponsor spent [\d.]+ CCD\)/g, '');

/** The one security sentence, used verbatim on every page, plus the honest testnet note. */
export const ENFORCEMENT = 'The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.';
export const ENFORCEMENT_NOTE = 'New tasks use custody v2: the escrow has 5 keys (agent, worker, verifier A, verifier B and a second worker key) and needs 4. The team holds 3 of them (the agent key and both verifier keys), below the threshold, so the team alone cannot move a locked wage anywhere except back to the hirer before payout: that refund is the one transfer the worker pre-signs at accept (the whole wage, back to the hirer, as the escrow\'s first transaction). The order "the contract decides first" is still enforced by our verifier service until Protocol-Level Locks, and hirer + worker together with one verifier key could still move a wage at protocol level. Tasks created before custody v2 used 4 keys with threshold 3, where the team held the threshold.';
/** Custody v2 limit, verbatim wherever the residual team power is stated. */
export const CUSTODY_LIMIT = 'The team alone cannot move a locked wage anywhere except back to the hirer before payout.';
