/** Display wording: the product shows "proof" and "anchor", not "receipt". API field names and ids are untouched; this only rewrites what people read. */
export const plainCopy = (s: string): string =>
  s.replace(/\bReceipt anchor\b/g, 'Proof anchor').replace(/\breceipt anchored\b/g, 'proof anchored').replace(/\bReceipts\b/g, 'Signed proofs').replace(/\breceipts\b/g, 'signed proofs').replace(/\bSigned receipt\b/g, 'Signed proof').replace(/\bReceipt\b/g, 'Signed proof').replace(/\breceipt\b/g, 'proof');
