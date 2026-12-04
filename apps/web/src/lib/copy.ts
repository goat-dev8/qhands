/** Display wording: the product shows "proof" and "anchor", not "receipt", and keeps internal names out of what people read. API field names and ids are untouched; this only rewrites what people read. */
export const plainCopy = (s: string): string =>
  s.replace(/\bReceipt anchor\b/g, 'Proof anchor').replace(/\breceipt anchored\b/g, 'proof anchored').replace(/\bReceipts\b/g, 'Signed proofs').replace(/\breceipts\b/g, 'signed proofs').replace(/\bSigned receipt\b/g, 'Signed proof').replace(/\bReceipt\b/g, 'Signed proof').replace(/\breceipt\b/g, 'proof')
    .replace(/\s*\((?:fix for the FEAS H3 hole)\)/g, ' (possible in an earlier 2-of-3 design, closed by the 4-key design)')
    .replace(/\bgowe-derived accounts\b/g, 'team test accounts').replace(/\bgowe accounts\b/g, 'team test accounts')
    .replace(/`?m1-run-[0-9A-Za-z.\-]+\.json`?/g, 'an evidence run')
    .replace(/\s*\(sponsor spent [\d.]+ CCD\)/g, '');

/** The one security sentence, used verbatim on every page, plus the honest testnet note. */
export const ENFORCEMENT = 'The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.';
export const ENFORCEMENT_NOTE = 'On testnet the team holds 3 of the 4 keys (the agent key and both verifier keys), and the threshold is 3, so the operator could move a wage; "the contract decides first" is enforced by our verifier service until Protocol-Level Locks. The recorded transaction E4b shows that agent + worker + one verifier key can also move a wage at protocol level.';
