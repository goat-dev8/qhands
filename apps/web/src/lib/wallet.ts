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

/** The wallet's view of this site: connected or not, and which accounts it allows the site to use. */
export interface SiteState { connected: boolean; accounts: string[] }
const short6 = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;
const notWhitelisted = (e: unknown) => /whitelist|not connected|not allowed|no connected account/i.test(String((e as Error)?.message ?? e));

/**
 * Passive check, never opens a popup: the wallet reports a most recently selected account only when this site is connected;
 * in that case requestAccounts() resolves with the connected accounts without prompting.
 */
export async function walletSiteState(provider?: any): Promise<SiteState> {
  try {
    const p = provider ?? await (await import('@concordium/browser-wallet-api-helpers')).detectConcordiumProvider(1500);
    const recent = await p.getMostRecentlySelectedAccount?.();
    if (!recent) return { connected: false, accounts: [] };
    const accounts: string[] = (await p.requestAccounts?.().catch(() => [recent])) ?? [recent];
    return { connected: true, accounts: accounts.length ? accounts : [recent] };
  } catch { return { connected: false, accounts: [] }; }
}

export type EnsureResult = { ok: true; provider: any } | { ok: false; code: 'wallet_missing' | 'wallet_not_connected' | 'wallet_account_differs'; message: string };

/**
 * Before any wallet call: the wallet must have this site connected AND allow it to use `account` (the saved worker account).
 * Not connected: opens the wallet's connect popup (the user picks the accounts). Connected with other accounts only: the
 * wallet cannot add one through the API, so the message says what to change. Nothing is sent anywhere before this passes.
 */
export async function ensureWalletForAccount(account: string, provider?: any, runConnect = false): Promise<EnsureResult> {
  let p = provider;
  if (!p) {
    try { p = await (await import('@concordium/browser-wallet-api-helpers')).detectConcordiumProvider(1500); }
    catch { return { ok: false, code: 'wallet_missing', message: 'No Concordium Browser Wallet found in this browser.' }; }
  }
  let st: SiteState = runConnect ? { connected: false, accounts: [] } : await walletSiteState(p);
  if (!st.connected) {
    try { const list: string[] = await p.requestAccounts(); st = { connected: list.length > 0, accounts: list }; }
    catch (e) { return { ok: false, code: 'wallet_not_connected', message: `The wallet did not connect this site (${String((e as Error)?.message ?? e)}). Press the button again and approve the connection, tick ${short6(account)} when it asks which accounts.` }; }
  }
  if (!st.connected || st.accounts.length === 0) return { ok: false, code: 'wallet_not_connected', message: `The wallet has no account connected to this site. Approve the connection and tick ${short6(account)}.` };
  if (!st.accounts.includes(account)) return { ok: false, code: 'wallet_account_differs', message: `This site is connected to ${st.accounts.map(short6).join(', ')}, not ${short6(account)}. In the wallet, remove this site from its connected sites, press the button again and tick ${short6(account)}.` };
  return { ok: true, provider: p };
}

/** Runs a wallet call; if the wallet answers "not whitelisted" it runs the connect step once and retries once. */
export async function withWalletRetry<T>(account: string, provider: any, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (e) {
    if (!notWhitelisted(e)) throw e;
    const again = await ensureWalletForAccount(account, provider, true);
    if (!again.ok) throw new Error(again.message);
    return fn();
  }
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
export async function verifyWithConcordium(account: string, post: (path: string, body: unknown) => Promise<{ status: number; body: any }>, onStep?: (s: string) => void, injected?: any, paths: { request: string; present: string } = { request: '/worker/verification/request', present: '/worker/verification/present' }, presentStep = 'Verifying your presentation and writing your worker record (about a minute)…'): Promise<VerifyOutcome> {
  const w = injected ? { present: true, supportsV1: typeof injected.requestVerifiablePresentationV1 === 'function', reason: undefined as string | undefined } : await detectWallet();
  if (!w.present || !w.supportsV1) return { status: 'error', message: w.reason ?? 'Wallet not available.' };
  onStep?.('Checking that your wallet has this site connected…');
  const ens = await ensureWalletForAccount(account, injected);
  if (!ens.ok) return { status: 'refused', code: ens.code, message: ens.message }; // before the verifier anchors anything
  const provider: any = ens.provider;
  onStep?.('Asking the verifier for a request (it anchors it on chain, about 10 seconds)…');
  const req = await post(paths.request, { account });
  if (req.status === 501) return { status: 'pending', reason: String(req.body?.message ?? req.body?.reason ?? 'verifier not wired') };
  if (req.status !== 200 || !req.body?.request || !req.body?.requestMac) return { status: 'error', message: String(req.body?.message ?? `HTTP ${req.status}`) };
  const sdk: any = await import('@concordium/web-sdk');
  const request = sdk.VerificationRequestV1.fromJSON(req.body.request);
  onStep?.(`Approve the request in your Concordium wallet. In its dialog open the account selector and choose ${account.slice(0, 8)}…${account.slice(-6)} (the wallet preselects its first account).`);
  let presentation: unknown;
  try { presentation = await withWalletRetry(account, provider, () => provider.requestVerifiablePresentationV1(request)); }
  catch (e) { return { status: 'refused', code: 'wallet_declined', message: 'The wallet did not create a presentation: ' + String((e as Error)?.message ?? e), vraTx: req.body.vraTx }; }
  onStep?.(presentStep);
  const sent = await post(paths.present, { account, request: req.body.request, requestMac: req.body.requestMac, presentation: JSON.parse(JSON.stringify(presentation, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) });
  if (sent.status === 200 && sent.body?.status === 'recorded') return { status: 'recorded', residence: sent.body.residence ?? sent.body.legalName, expiresMs: sent.body.expiresMs, vraTx: sent.body.vraTx ?? sent.body.ownerProof?.vraTx, vaaTx: sent.body.vaaTx ?? sent.body.ownerProof?.vaaTx, recordTx: sent.body.recordTx ?? sent.body.ownerProof?.bindingTx ?? sent.body.businessProof?.bindingTx ?? sent.body.vaaTx };
  if (sent.body?.refused) return { status: 'refused', code: String(sent.body.error), message: String(sent.body.message), vraTx: req.body.vraTx };
  return { status: 'error', message: String(sent.body?.message ?? `HTTP ${sent.status}`) };
}

/**
 * The worker's own contract calls (accept, submit_proof) in the Concordium Browser Wallet: QHands' sponsor has already signed this exact
 * transaction (it pays the fee); the wallet shows it, adds the worker's signature and submits it. Returns the transaction hash.
 */
export async function sendSponsoredWithWallet(account: string, txJson: string, provider?: any): Promise<string> {
  const ens = await ensureWalletForAccount(account, provider);
  if (!ens.ok) throw new Error(ens.message);
  const { Transaction } = await import('@concordium/web-sdk');
  const signable = Transaction.fromJSONString(txJson, Transaction.signableFromJSON as never);
  return withWalletRetry(account, ens.provider, () => ens.provider.sendSponsoredTransaction(account, signable));
}
/** Signs a plain-text message with the account's keys in the Concordium Browser Wallet (signMessage). Returns the account signature map. */
export async function signMessageWithWallet(account: string, message: string, provider?: any): Promise<Record<string, Record<string, string>>> {
  const ens = await ensureWalletForAccount(account, provider);
  if (!ens.ok) throw new Error(ens.message);
  return withWalletRetry(account, ens.provider, () => ens.provider.signMessage(account, message));
}
export async function walletPresent(): Promise<boolean> {
  try { const { detectConcordiumProvider } = await import('@concordium/browser-wallet-api-helpers'); await detectConcordiumProvider(1500); return true; } catch { return false; }
}

// ---- owner consent anchored on chain from the Browser Wallet: RegisterData `QHC1` + sha256(canonical question), sent from the owner account ----

const toHex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => new Uint8Array((h.match(/../g) ?? []).map(x => parseInt(x, 16)));

/** The RegisterData bytes of a consent anchor: ASCII "QHC1" followed by the 32-byte question hash. */
export function consentAnchorBytes(questionHashHex: string): Uint8Array {
  if (!/^[0-9a-f]{64}$/i.test(questionHashHex)) throw new Error('the question hash must be 64 hex characters');
  return new Uint8Array([...new TextEncoder().encode('QHC1'), ...fromHex(questionHashHex.toLowerCase())]);
}

/**
 * Before the wallet is asked to send anything: re-derives the anchor in the browser from the question shown on the page.
 * The canonical text must be exactly the question on the page (sorted keys), its sha256 must be the question hash, and the
 * anchor bytes must be "QHC1" + that hash. Returns the hex to anchor; throws when the server's answer does not match.
 */
export async function checkConsentAnchor(question: Record<string, unknown>, server: { canonical: string; questionHash: string; anchorDataHex: string }): Promise<string> {
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(server.canonical); } catch { throw new Error('QHands sent an unreadable question text; nothing was anchored.'); }
  const want = { v: 1, ...question };
  const sameKeys = Object.keys(parsed).sort().join(',') === Object.keys(want).sort().join(',');
  if (!sameKeys || Object.keys(want).some(k => parsed[k] !== (want as Record<string, unknown>)[k])) throw new Error('The question QHands returned is not the question on this page; nothing was anchored.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(server.canonical)));
  if (toHex(digest) !== server.questionHash.toLowerCase()) throw new Error('The question hash does not match the question text; nothing was anchored.');
  const hex = toHex(consentAnchorBytes(server.questionHash));
  if (hex !== server.anchorDataHex.toLowerCase()) throw new Error('The anchor data does not match the question hash; nothing was anchored.');
  return hex;
}

/** True when the wallet answered with a decline (the popup was rejected or closed). */
export const walletDeclined = (e: unknown) => /reject|denied|declin|cancel|closed/i.test(String((e as Error)?.message ?? e));

/**
 * Sends the consent anchor as a RegisterData transaction from `account` through the Concordium Browser Wallet
 * (sendTransaction; the wallet builds the header and the owner account pays the fee). Returns the transaction hash.
 */
export async function anchorConsentWithWallet(account: string, anchorDataHex: string, provider?: any): Promise<string> {
  if (!/^[0-9a-f]+$/i.test(anchorDataHex) || anchorDataHex.length !== 72 || !anchorDataHex.toLowerCase().startsWith(toHex(new TextEncoder().encode('QHC1')))) throw new Error('not a QHC1 consent anchor');
  const ens = await ensureWalletForAccount(account, provider);
  if (!ens.ok) throw new Error(ens.message);
  const { AccountTransactionType, DataBlob } = await import('@concordium/web-sdk');
  const bytes = fromHex(anchorDataHex);
  const data = new DataBlob(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return withWalletRetry(account, ens.provider, () => ens.provider.sendTransaction(account, AccountTransactionType.RegisterData, { data }));
}
