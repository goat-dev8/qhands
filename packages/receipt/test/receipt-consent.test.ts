import { describe, it, expect } from 'vitest';
import { ReceiptSchema, receiptSha256, receiptBytes, hybridSign, hybridVerify, envelopeHash, generateHybridKeys, type Receipt } from '../src/index.js';

/** A receipt as issued before the optional consent field existed. Its hash below was computed with that earlier code. */
const OLD: Receipt = {
  v: 1, type: 'hands-receipt', network: 'concordium-testnet', taskId: 'T-0ld0000001', agentToken: '1716', agentAccount: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ',
  workerAccount: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3', escrowAccount: '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv', asset: 'EUDemo', amountMicro: '1000000', decimals: 6,
  nonceWord: 'amber-otter', proofPlaintextSha256: 'aa'.repeat(32), proofCiphertextSha256: 'bb'.repeat(32), fundTx: 'cc'.repeat(32), releaseTx: 'dd'.repeat(32), releaseKeyIndexes: [0, 1, 2, 3],
  verdict: 'approved', decidedAt: '2026-12-08T10:00:00.000Z', signerPqKeyHash: 'ee'.repeat(32),
};
const OLD_SHA256 = 'c477570002762a0a3118f48166c981b88c27ec3b8e0c90f36ad8d04b851a047f';
const CONSENT = { tx: '12'.repeat(32), questionHash: '34'.repeat(32) };

describe('receipt consent field (optional, inside the hashed part)', () => {
  it('old receipts keep exactly their bytes and hash', () => {
    const parsed = ReceiptSchema.parse(OLD);
    expect('consent' in parsed).toBe(false);
    expect(receiptSha256(OLD)).toBe(OLD_SHA256);
    expect(receiptSha256(JSON.parse(JSON.stringify(OLD)))).toBe(OLD_SHA256);
    expect(Buffer.from(receiptBytes(OLD)).toString()).not.toContain('consent');
  });
  it('an old signed envelope still verifies and hashes the same', () => {
    const keys = generateHybridKeys(); const env = hybridSign(ReceiptSchema.parse(OLD), keys);
    expect(hybridVerify(env)).toBe(true);
    expect(envelopeHash(JSON.parse(JSON.stringify(env)))).toBe(envelopeHash(env));
  });
  it('a receipt with consent hashes differently, verifies, and any change to the consent breaks the signature', () => {
    const withConsent = ReceiptSchema.parse({ ...OLD, consent: CONSENT });
    expect(withConsent.consent).toEqual(CONSENT);
    expect(receiptSha256(withConsent)).not.toBe(OLD_SHA256);
    const keys = generateHybridKeys(); const env = hybridSign(withConsent, keys);
    expect(hybridVerify(env)).toBe(true);
    const tampered = JSON.parse(JSON.stringify(env)); tampered.receipt.consent.tx = '56'.repeat(32);
    expect(hybridVerify(tampered)).toBe(false);
    const stripped = JSON.parse(JSON.stringify(env)); delete stripped.receipt.consent;
    expect(hybridVerify(stripped)).toBe(false);
  });
  it('the consent field takes exactly a 64-hex tx and question hash', () => {
    expect(() => ReceiptSchema.parse({ ...OLD, consent: { tx: 'xy', questionHash: CONSENT.questionHash } })).toThrow();
    expect(() => ReceiptSchema.parse({ ...OLD, consent: { ...CONSENT, extra: 'no' } })).toThrow();
  });
});
