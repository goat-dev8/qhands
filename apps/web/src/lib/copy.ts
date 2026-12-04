/** Display wording: the product shows "proof" and "anchor", not "receipt", and keeps internal names out of what people read. API field names and ids are untouched; this only rewrites what people read. */
export const plainCopy = (s: string): string =>
  s.replace(/\bReceipt anchor\b/g, 'Proof anchor').replace(/\breceipt anchored\b/g, 'proof anchored').replace(/\bReceipts\b/g, 'Signed proofs').replace(/\breceipts\b/g, 'signed proofs').replace(/\bSigned receipt\b/g, 'Signed proof').replace(/\bReceipt\b/g, 'Signed proof').replace(/\breceipt\b/g, 'proof')
    .replace(/\s*\((?:fix for the FEAS H3 hole)\)/g, ' (possible in an earlier 2-of-3 design, closed by the 4-key design)')
    .replace(/\bgowe-derived accounts\b/g, 'team test accounts').replace(/\bgowe accounts\b/g, 'team test accounts')
    .replace(/`?m1-run-[0-9A-Za-z.\-]+\.json`?/g, 'an evidence run')
    .replace(/\s*\(sponsor spent [\d.]+ CCD\)/g, '');
