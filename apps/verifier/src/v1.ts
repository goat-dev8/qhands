import type { RecordFromPresentationRequest, RecordFromPresentationResult } from '@qhands/chain';

/** What the verifier needs from Verify & Access V1. The real implementation (v1-real.ts) uses the web SDK; tests inject a fake. */
export interface V1Port {
  /** Builds and anchors a VerificationRequestV1 (VRA) for the worker onboarding statements: 18+ and revealed country of residence. */
  createRequest(o: { contextString: string; connectionId: string; nonceHex: string; /** 'business': reveal the legal name and legal country of a business identity (business identity providers only) */ kind?: 'worker' | 'business' }): Promise<{ requestJson: unknown; vraTx: string }>;
  /**
   * Checks the presentation against the anchored request, anchors the audit record (VAA) and returns the facts the verifier may rely on.
   * `ok:false` when the verifier-side check fails (for example the holder is under 18): then there is no VAA.
   */
  /**
   * Optional cheap pre-check: the account the presentation's credential belongs to (a chain read, no transaction), or null when it cannot be read.
   * Lets the verifier refuse a presentation made with another account's credential BEFORE it anchors an audit record, so the request is not spent.
   */
  holderOf?(presentationJson: unknown): Promise<string | null>;
  audit(o: { requestJson: unknown; presentationJson: unknown }): Promise<
    | { ok: true; vraTx: string; vaaTx: string; holderAccount: string; residence: string | null; validToMs: number | null; nodeVerified: boolean; /** every attribute the presentation reveals (AttributeValue statements) */ revealed?: Record<string, string>; /** on-chain index of the identity provider that issued the credential */ issuerIdp?: number | null }
    | { ok: false; reason: string }
  >;
}
export type { RecordFromPresentationRequest, RecordFromPresentationResult };
