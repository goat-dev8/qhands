import { randomUUID } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { getClient, policyVerifierActor, safeErr } from '@qhands/chain';
import type { V1Port } from './v1.js';

const toJsonSafe = (o: unknown) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
const { VerificationRequestV1, VerifiablePresentationV1, VerificationAuditRecordV1, IdentityProviderDID } = sdk as any;

/**
 * Pulls the revealed country of residence out of a presentation JSON. In a presentation the SDK turns a requested RevealAttribute into an
 * AttributeValue statement that carries the value (`revealRequestedStatements`), so that is what a wallet's presentation contains.
 * Null when it was not revealed.
 */
export function revealedResidence(presentationJson: any): string | null {
  const vc = presentationJson?.verifiableCredential?.[0];
  const stmts: any[] = vc?.credentialSubject?.statement ?? [];
  for (const st of stmts) {
    if (st?.attributeTag === 'countryOfResidence' && st?.type === 'AttributeValue' && typeof st.attributeValue === 'string' && /^[A-Z0-9]{2}$/.test(st.attributeValue)) return st.attributeValue;
  }
  return null;
}
/** The end of the credential's validity (ISO `validUntil` of the account credential), in ms; null when absent. */
export function credentialValidToMs(presentationJson: any): number | null {
  const t = Date.parse(presentationJson?.verifiableCredential?.[0]?.validUntil ?? '');
  return Number.isFinite(t) ? t : null;
}
/** Every attribute a presentation reveals: the AttributeValue statements of its first credential (tag -> value). */
export function revealedAttributes(presentationJson: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const st of presentationJson?.verifiableCredential?.[0]?.credentialSubject?.statement ?? []) {
    if (st?.type === 'AttributeValue' && typeof st.attributeTag === 'string' && typeof st.attributeValue === 'string') out[st.attributeTag] = st.attributeValue;
  }
  return out;
}
/** The identity provider index in the credential's issuer DID (did:ccd:testnet:idp:<n>), or null. */
export function issuerIdpOf(presentationJson: any): number | null {
  const m = /^did:ccd:(?:testnet|mainnet):idp:(\d+)$/.exec(String(presentationJson?.verifiableCredential?.[0]?.issuer ?? ''));
  return m ? Number(m[1]) : null;
}
/** Business identity providers on testnet: "Test IDP (Business)" (index 2, a simulated business IDP) and "Global FinReg Testnet" (index 4). */
export const BUSINESS_IDP_FALLBACK = [2, 4];
export const isBusinessIdpName = (name: string) => /business|finreg/i.test(name);
/**
 * The business-owner statements: the legal name and the legal country of a business identity, revealed. Accepted issuers: the business
 * identity providers only (a personal identity has no legal name).
 */
export function buildBusinessClaims(idpIndexes: number[]) {
  return VerificationRequestV1.claimsBuilder()
    .addAccountClaims(idpIndexes.map(i => new IdentityProviderDID('Testnet', i)), (b: any) => b.revealAttribute(sdk.AttributeKeyString.legalName).revealAttribute(sdk.AttributeKeyString.legalCountry))
    .getClaims();
}
export function holderCredId(presentationJson: any): string | null {
  const did = presentationJson?.verifiableCredential?.[0]?.credentialSubject?.id ?? '';
  return /^did:ccd:(?:testnet|mainnet):cred:([0-9a-f]{96})$/.exec(did)?.[1] ?? null;
}

/**
 * The worker onboarding statements: 18 or older, and the country of residence revealed. Accepted issuers: every identity provider on
 * testnet (read from the chain at request time), so a worker may use any testnet identity provider their wallet offers.
 */
export function buildWorkerClaims(idpIndexes: number[]) {
  return VerificationRequestV1.claimsBuilder()
    .addAccountClaims(idpIndexes.map(i => new IdentityProviderDID('Testnet', i)), (b: any) => b.addMinimumAge(18).revealAttribute(sdk.AttributeKeyString.countryOfResidence))
    .getClaims();
}

/** Real Verify & Access V1 on testnet. The verifier policy account pays the anchors (VRA and VAA). */
export function createRealV1Port(deps: { client?: any; sender?: () => Promise<{ sender: any; signer: any }>; audit?: any; presentation?: any; request?: any } = {}): V1Port {
  const client = deps.client ?? getClient();
  const AuditV1 = deps.audit ?? VerificationAuditRecordV1, PresentationV1 = deps.presentation ?? VerifiablePresentationV1, RequestV1 = deps.request ?? VerificationRequestV1;
  const sender = deps.sender ?? (async () => { const a = await policyVerifierActor(); return { sender: sdk.AccountAddress.fromBase58(a.address), signer: sdk.buildAccountSigner((await import('@qhands/chain')).roleSigningKeyHex('policyVerifier')) }; });
  return {
    async createRequest(o) {
      const v = await sender();
      const business = o.kind === 'business';
      const idps: number[] = [], bizIdps: number[] = [];
      for await (const ip of client.getIdentityProviders()) { const n = Number((ip as any).ipIdentity); idps.push(n); if (isBusinessIdpName(String((ip as any).ipDescription?.name ?? ''))) bizIdps.push(n); }
      const claims = business ? buildBusinessClaims(bizIdps.length ? bizIdps : BUSINESS_IDP_FALLBACK) : buildWorkerClaims(idps.length ? idps : [0]);
      const purpose = business ? 'business-owner' : 'worker-onboarding';
      const { type: _t, ...context } = VerificationRequestV1.createSimpleContext(Buffer.from(o.nonceHex, 'hex'), o.connectionId, `qhands-${purpose}`, o.contextString);
      const request = await RequestV1.createAndAnchor(client, { sender: v.sender, signer: v.signer }, context, claims, { app: 'qhands', purpose });
      await client.waitForTransactionFinalization(request.transactionRef, 180000);
      return { requestJson: toJsonSafe(request.toJSON()), vraTx: request.transactionRef.toString() };
    },
    async holderOf(presentationJson) {
      try {
        const pj = toJsonSafe((PresentationV1.fromJSON(presentationJson)).toJSON());
        const credId = holderCredId(pj); if (!credId) return null;
        return (await client.getAccountInfo(sdk.CredentialRegistrationId.fromHexString(credId))).accountAddress.address;
      } catch { return null; }
    },
    async audit(o) {
      try {
        const request = RequestV1.fromJSON(o.requestJson);
        const presentation = PresentationV1.fromJSON(o.presentationJson);
        const v = await sender();
        // createAndAnchor checks the contexts, verifies the presentation with the node (network below), checks credentials are active,
        // the request anchor on chain and the claims against the request; only then it anchors the audit record (VAA).
        const audit = await AuditV1.createAndAnchor(randomUUID(), request, presentation, client, { metadata: { sender: v.sender, signer: v.signer }, info: { app: 'qhands' } }, { network: 'Testnet' });
        if (audit.type !== 'success') return { ok: false, reason: 'verifier-side check failed: ' + ((audit.error as Error)?.message ?? JSON.stringify(audit.error ?? audit.type)).slice(0, 300) };
        await client.waitForTransactionFinalization(audit.result.anchorTransactionRef, 180000);
        const pj = toJsonSafe(presentation.toJSON());
        const credId = holderCredId(pj);
        const holder = credId ? (await client.getAccountInfo(sdk.CredentialRegistrationId.fromHexString(credId))).accountAddress.address : null;
        return { ok: true, vraTx: request.transactionRef.toString(), vaaTx: audit.result.anchorTransactionRef.toString(), holderAccount: holder ?? '', residence: revealedResidence(pj), validToMs: credentialValidToMs(pj), nodeVerified: true, revealed: revealedAttributes(pj), issuerIdp: issuerIdpOf(pj) };
      } catch (e) { return { ok: false, reason: safeErr(e) }; }
    },
  };
}
