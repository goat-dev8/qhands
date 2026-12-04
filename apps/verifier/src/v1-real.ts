import { randomUUID } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { getClient, policyVerifierActor, safeErr } from '@qhands/chain';
import type { V1Port } from './v1.js';

const toJsonSafe = (o: unknown) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
const { VerificationRequestV1, VerifiablePresentationV1, VerificationAuditRecordV1, IdentityProviderDID } = sdk as any;

/** Pulls the revealed country of residence out of a presentation JSON (the RevealAttribute proof value). Null when not revealed. */
export function revealedResidence(presentationJson: any): string | null {
  const vc = presentationJson?.verifiableCredential?.[0];
  const stmts: any[] = vc?.credentialSubject?.statement ?? [];
  const proofs: any[] = vc?.proof?.proofValue ?? [];
  for (let i = 0; i < stmts.length; i++) {
    if (stmts[i]?.type === 'RevealAttribute' && stmts[i]?.attributeTag === 'countryOfResidence') {
      const p = proofs[i]; const v = p?.attribute ?? p?.value ?? p?.proof?.attribute;
      if (typeof v === 'string' && /^[A-Z0-9]{2}$/.test(v)) return v;
    }
  }
  return null;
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
export function createRealV1Port(): V1Port {
  const client = getClient();
  const sender = async () => { const a = await policyVerifierActor(); return { sender: sdk.AccountAddress.fromBase58(a.address), signer: sdk.buildAccountSigner((await import('@qhands/chain')).roleSigningKeyHex('policyVerifier')) }; };
  return {
    async createRequest(o) {
      const v = await sender();
      const idps: number[] = []; for await (const ip of client.getIdentityProviders()) idps.push(Number((ip as any).ipIdentity));
      const claims = buildWorkerClaims(idps.length ? idps : [0]);
      const { type: _t, ...context } = VerificationRequestV1.createSimpleContext(Buffer.from(o.nonceHex, 'hex'), o.connectionId, 'qhands-worker-onboarding', o.contextString);
      const request = await VerificationRequestV1.createAndAnchor(client, { sender: v.sender, signer: v.signer }, context, claims, { app: 'qhands', purpose: 'worker-onboarding' });
      await client.waitForTransactionFinalization(request.transactionRef, 180000);
      return { requestJson: toJsonSafe(request.toJSON()), vraTx: request.transactionRef.toString() };
    },
    async audit(o) {
      try {
        const request = VerificationRequestV1.fromJSON(o.requestJson);
        const presentation = VerifiablePresentationV1.fromJSON(o.presentationJson);
        const node = await VerifiablePresentationV1.verifyWithNode(presentation, client, 'Testnet');
        if (node.type !== 'success') return { ok: false, reason: 'node verification: ' + node.type };
        const v = await sender();
        const audit = await VerificationAuditRecordV1.createAndAnchor(randomUUID(), request, presentation, client, { metadata: { sender: v.sender, signer: v.signer }, info: { app: 'qhands' } });
        if (audit.type !== 'success') return { ok: false, reason: 'verifier-side check failed: ' + JSON.stringify(audit.error ?? audit.type).slice(0, 200) };
        await client.waitForTransactionFinalization(audit.result.anchorTransactionRef, 180000);
        const pj = toJsonSafe(presentation.toJSON());
        const credId = holderCredId(pj);
        const holder = credId ? (await client.getAccountInfo(sdk.CredentialRegistrationId.fromHexString(credId))).accountAddress.address : null;
        return { ok: true, vraTx: request.transactionRef.toString(), vaaTx: audit.result.anchorTransactionRef.toString(), holderAccount: holder ?? '', residence: revealedResidence(pj), validToMs: null, nodeVerified: true };
      } catch (e) { return { ok: false, reason: safeErr(e) }; }
    },
  };
}
