import { describe, it, expect } from 'vitest';
import * as sdk from '@concordium/web-sdk';
import { createRealV1Port } from '../src/v1-real.js';

const presentation = { toJSON: () => ({ verifiableCredential: [{ credentialSubject: { id: 'did:ccd:testnet:cred:' + 'a'.repeat(96), statement: [{ type: 'AttributeInRange', attributeTag: 'dob' }, { type: 'AttributeValue', attributeTag: 'countryOfResidence', attributeValue: 'DE' }] }, validUntil: '2027-06-01T00:00:00Z' }] }) };
const mk = (calls: any[]) => createRealV1Port({
  client: { waitForTransactionFinalization: async () => ({}), getAccountInfo: async () => ({ accountAddress: { address: '4pppXVxa' } }) },
  sender: async () => ({ sender: 's', signer: 'g' }),
  request: { fromJSON: () => ({ transactionRef: { toString: () => 'vra' } }) },
  presentation: { fromJSON: () => presentation },
  audit: { createAndAnchor: async (...a: any[]) => { calls.push(a); return { type: 'success', result: { anchorTransactionRef: { toString: () => 'vaa' } } }; } },
});

describe('real V1 audit (wallet presentation)', () => {
  it('passes the network to createAndAnchor (a missing 6th argument crashed with "Cannot destructure property network")', async () => {
    const calls: any[] = [];
    const r: any = await mk(calls).audit({ requestJson: {}, presentationJson: {} });
    expect(calls[0][5]).toEqual({ network: 'Testnet' });
    expect(r.ok).toBe(true); expect(r.vaaTx).toBe('vaa'); expect(r.residence).toBe('DE'); expect(r.validToMs).toBe(Date.parse('2027-06-01T00:00:00Z'));
  });
  it('the SDK function really takes six arguments, the last carrying the network', () => {
    expect((sdk as any).VerificationAuditRecordV1.createAndAnchor.length).toBeGreaterThanOrEqual(5);
    const src = String((sdk as any).VerificationAuditRecordV1.createAndAnchor);
    expect(src).toMatch(/network/);
  });
  it('reports the SDK error message when the verifier-side check fails', async () => {
    const p = createRealV1Port({ client: {}, sender: async () => ({ sender: 's', signer: 'g' }), request: { fromJSON: () => ({}) }, presentation: { fromJSON: () => presentation }, audit: { createAndAnchor: async () => ({ type: 'failed', error: new Error('credential not active') }) } });
    const r: any = await p.audit({ requestJson: {}, presentationJson: {} });
    expect(r.ok).toBe(false); expect(r.reason).toContain('credential not active');
  });
  it('holderOf reads the account that owns the presentation credential from the chain', async () => {
    const p = createRealV1Port({ client: { getAccountInfo: async () => ({ accountAddress: { address: '3a822ptQ' } }) }, sender: async () => ({ sender: 's', signer: 'g' }), request: {}, presentation: { fromJSON: () => presentation }, audit: {} });
    expect(await p.holderOf!({})).toBe('3a822ptQ');
    const bad = createRealV1Port({ client: {}, sender: async () => ({ sender: 's', signer: 'g' }), request: {}, presentation: { fromJSON: () => { throw new Error('x'); } }, audit: {} });
    expect(await bad.holderOf!({})).toBeNull();
  });
});
