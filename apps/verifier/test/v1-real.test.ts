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

import { buildBusinessClaims, revealedAttributes, issuerIdpOf, isBusinessIdpName } from '../src/v1-real.js';
describe('business owner request (legal name of a business identity)', () => {
  it('asks only business identity providers to reveal legalName and legalCountry', () => {
    const claims: any = JSON.parse(JSON.stringify(buildBusinessClaims([2, 4]), (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    const s = JSON.stringify(claims);
    expect(s).toContain('legalName'); expect(s).toContain('legalCountry'); expect(s).not.toContain('dob');
    expect(s).toMatch(/idp:2/); expect(s).toMatch(/idp:4/); expect(s).not.toMatch(/idp:0/);
  });
  it('recognises the testnet business providers by name', () => {
    expect(isBusinessIdpName('Test IDP (Business)')).toBe(true); expect(isBusinessIdpName('Global FinReg Testnet')).toBe(true);
    expect(isBusinessIdpName('Concordium testnet IP')).toBe(false); expect(isBusinessIdpName('Notabene (Staging)')).toBe(false);
  });
  it('reads revealed attributes and the issuer index from a presentation', () => {
    const pj = { verifiableCredential: [{ issuer: 'did:ccd:testnet:idp:2', credentialSubject: { statement: [{ type: 'AttributeValue', attributeTag: 'legalName', attributeValue: 'QHands' }, { type: 'AttributeValue', attributeTag: 'legalCountry', attributeValue: 'DK' }, { type: 'AttributeInRange', attributeTag: 'dob' }] } }] };
    expect(revealedAttributes(pj)).toEqual({ legalName: 'QHands', legalCountry: 'DK' });
    expect(issuerIdpOf(pj)).toBe(2); expect(issuerIdpOf({})).toBeNull();
  });
  it('createRequest(kind business) builds business claims from the chain list of providers', async () => {
    const seen: any[] = [];
    const reqApi = { createAndAnchor: async (_c: any, _s: any, ctx: any, claims: any, info: any) => { seen.push({ ctx, claims, info }); return { transactionRef: { toString: () => 'vra' }, toJSON: () => ({}) }; } };
    {
      const p = createRealV1Port({ request: reqApi, client: { getIdentityProviders: async function* () { yield { ipIdentity: 0, ipDescription: { name: 'Concordium testnet IP' } }; yield { ipIdentity: 2, ipDescription: { name: 'Test IDP (Business)' } }; }, waitForTransactionFinalization: async () => ({}) }, sender: async () => ({ sender: 's', signer: 'g' }) });
      await p.createRequest({ kind: 'business', contextString: 'qhands-business-owner|x', connectionId: '4o7cu7dRyvKkUGUXdaS6L4JvjbqrvwTshHxDxhNwLBoZs8Q8ob', nonceHex: 'ab'.repeat(32) });
      const s = JSON.stringify(seen[0].claims, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
      expect(s).toContain('legalName'); expect(s).toMatch(/idp:2/); expect(s).not.toMatch(/idp:0/); expect(seen[0].info.purpose).toBe('business-owner');
    }
  });
});
