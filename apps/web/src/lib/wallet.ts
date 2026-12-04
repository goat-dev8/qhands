/**
 * Concordium Browser Wallet (>= 2.9) support. The code path is real:
 *   POST /worker/verification/request -> the Hands verifier returns { nonce, transactionRef } for an anchored request;
 *   the browser builds the claims (18+, country of residence in the allowed set) and calls requestVerifiablePresentationV1;
 *   the presentation goes to POST /worker/verification/present.
 * Until the verifier is wired (M3) the server answers "pending", and nothing is sent to the wallet.
 */
export interface WalletInfo { present: boolean; version?: string; supportsV1: boolean; reason?: string }
export const ALLOWED_RESIDENCE = ['DK', 'DE', 'FR', 'ES', 'IT', 'NL', 'SE', 'IE', 'PT', 'AT', 'BE', 'FI', 'PL'] as const;

function semverGte(v: string, min: [number, number]): boolean { const [a, b] = v.split('.').map(Number); return a > min[0] || (a === min[0] && (b ?? 0) >= min[1]); }

export async function detectWallet(): Promise<WalletInfo> {
  try {
    const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers');
    const provider: any = await Promise.race([detectConcordiumProvider(1500), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1800))]);
    const version: string | undefined = await provider.getVersion?.();
    const supportsV1 = typeof provider.requestVerifiablePresentationV1 === 'function' && (!version || semverGte(version, [2, 9]));
    return { present: true, version, supportsV1, reason: supportsV1 ? undefined : 'The wallet is older than 2.9 (no Verify & Access V1).' };
  } catch { return { present: false, supportsV1: false, reason: 'No Concordium Browser Wallet found in this browser.' }; }
}

/** The statements asked of a worker. Exposed for tests and for the request the verifier anchors. */
export async function buildClaims() {
  const sdk: any = await import('@concordium/web-sdk');
  return sdk.VerificationRequestV1.claimsBuilder().addAccountOrIdentityClaims([], (b: any) => b.addMinimumAge(18).addMembership('countryOfResidence', [...ALLOWED_RESIDENCE])).getClaims();
}

export type VerifyOutcome = { status: 'pending'; reason: string } | { status: 'presented'; detail: string } | { status: 'error'; message: string };

export async function verifyWithConcordium(account: string, post: (path: string, body: unknown) => Promise<{ status: number; body: any }>): Promise<VerifyOutcome> {
  const w = await detectWallet();
  if (!w.present || !w.supportsV1) return { status: 'error', message: w.reason ?? 'Wallet not available.' };
  const req = await post('/worker/verification/request', { account });
  if (req.body?.status === 'pending' || req.status === 501) return { status: 'pending', reason: String(req.body?.reason ?? 'verifier not wired') };
  if (req.status !== 200 || !req.body?.request) return { status: 'error', message: String(req.body?.message ?? `HTTP ${req.status}`) };
  const sdk: any = await import('@concordium/web-sdk');
  const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers');
  const provider: any = await detectConcordiumProvider();
  const request = sdk.VerificationRequestV1.fromJSON(req.body.request);
  const presentation = await provider.requestVerifiablePresentationV1(request);
  const sent = await post('/worker/verification/present', { account, presentation: JSON.parse(JSON.stringify(presentation)) });
  return sent.status === 200 ? { status: 'presented', detail: String(sent.body?.detail ?? 'accepted') } : { status: 'error', message: String(sent.body?.message ?? `HTTP ${sent.status}`) };
}
