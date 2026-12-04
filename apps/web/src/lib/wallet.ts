/**
 * Concordium Browser Wallet (>= 2.9) support. The code path is real:
 *   POST /worker/verification/request -> the QHands verifier returns the anchored request (VRA), its requestMac and expiry;
 *   the browser hands that exact request to requestVerifiablePresentationV1 (18+, revealed country of residence);
 *   POST /worker/verification/present sends { account, request, requestMac, presentation }; the verifier anchors the VAA and sends record_worker.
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

/** Connects the Browser Wallet and returns the selected account (the account that holds the identity credential). */
export async function connectWalletAccount(): Promise<string | null> {
  const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers');
  const provider: any = await detectConcordiumProvider(1500);
  const a = await provider.connect?.();
  return typeof a === 'string' && a.length === 50 ? a : null;
}

export interface TxRef { hash: string; explorer: string }
export type VerifyOutcome =
  | { status: 'pending'; reason: string }
  | { status: 'recorded'; residence: string; expiresMs: number; vraTx: TxRef; vaaTx: TxRef; recordTx: TxRef }
  | { status: 'refused'; code: string; message: string; vraTx?: TxRef }
  | { status: 'error'; message: string };

/**
 * The server (the QHands verifier) builds and anchors the request; the browser never builds its own claims. The request JSON and its
 * requestMac go back unchanged with the presentation, so the verifier can check it issued exactly this request for exactly this account.
 */
export async function verifyWithConcordium(account: string, post: (path: string, body: unknown) => Promise<{ status: number; body: any }>, onStep?: (s: string) => void): Promise<VerifyOutcome> {
  const w = await detectWallet();
  if (!w.present || !w.supportsV1) return { status: 'error', message: w.reason ?? 'Wallet not available.' };
  onStep?.('Asking the verifier for a request (it anchors it on chain, about 10 seconds)…');
  const req = await post('/worker/verification/request', { account });
  if (req.status === 501) return { status: 'pending', reason: String(req.body?.message ?? req.body?.reason ?? 'verifier not wired') };
  if (req.status !== 200 || !req.body?.request || !req.body?.requestMac) return { status: 'error', message: String(req.body?.message ?? `HTTP ${req.status}`) };
  const sdk: any = await import('@concordium/web-sdk');
  const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers');
  const provider: any = await detectConcordiumProvider();
  const request = sdk.VerificationRequestV1.fromJSON(req.body.request);
  onStep?.(`Approve the request in your Concordium wallet. In its dialog open the account selector and choose ${account.slice(0, 8)}…${account.slice(-6)} (the wallet preselects its first account).`);
  let presentation: unknown;
  try { presentation = await provider.requestVerifiablePresentationV1(request); }
  catch (e) { return { status: 'refused', code: 'wallet_declined', message: 'The wallet did not create a presentation: ' + String((e as Error)?.message ?? e), vraTx: req.body.vraTx }; }
  onStep?.('Verifying your presentation and writing your worker record (about a minute)…');
  const sent = await post('/worker/verification/present', { account, request: req.body.request, requestMac: req.body.requestMac, presentation: JSON.parse(JSON.stringify(presentation, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) });
  if (sent.status === 200 && sent.body?.status === 'recorded') return { status: 'recorded', residence: sent.body.residence, expiresMs: sent.body.expiresMs, vraTx: sent.body.vraTx, vaaTx: sent.body.vaaTx, recordTx: sent.body.recordTx };
  if (sent.body?.refused) return { status: 'refused', code: String(sent.body.error), message: String(sent.body.message), vraTx: req.body.vraTx };
  return { status: 'error', message: String(sent.body?.message ?? `HTTP ${sent.status}`) };
}

/**
 * The worker's own contract calls (accept, submit_proof) in the Concordium Browser Wallet: QHands' sponsor has already signed this exact
 * transaction (it pays the fee); the wallet shows it, adds the worker's signature and submits it. Returns the transaction hash.
 */
export async function sendSponsoredWithWallet(account: string, txJson: string): Promise<string> {
  const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers');
  const { Transaction } = await import('@concordium/web-sdk');
  const provider: any = await detectConcordiumProvider(3000);
  const signable = Transaction.fromJSONString(txJson, Transaction.signableFromJSON as never);
  return provider.sendSponsoredTransaction(account, signable);
}
export async function walletPresent(): Promise<boolean> {
  try { const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers'); await detectConcordiumProvider(1500); return true; } catch { return false; }
}
