/**
 * hire_agent: the hiring side of an agent-to-agent paid call. The reverse of the worker's check, done BEFORE any money moves:
 *   1. the worker agent's badge is valid from a finalized registry read, and its card hash equals the on-chain metadata_hash
 *   2. the card names the payment wallet; the 402 challenge must ask for exactly that wallet, in EUDemo, on testnet, within our max price
 *   3. a wage above the owner-consent cap needs a QHC1 consent anchor for this exact question (else `consent_required`)
 *   4. the payment is signed by the paying agent's funding account and the identity proof (token, payment binding) by its controller
 * After the call: the settlement transaction is read back from the chain (recipient, amount, token) and the signed attestation is verified.
 */
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import * as sdk from '@concordium/web-sdk';
import { createHash } from 'node:crypto';
import { AccountAddress } from '@concordium/web-sdk';
import { checkPayee, getClient, checkBadge, readAgent, readMetadataValue, fetchCard, readTransfer, signControl, evmPersonalSign, safeErr, accountSignerFrom, EXPLORER_TX, consentCapMicro, consentRequired, verifyWalletConsent, canonicalQuestion, questionHashHex, consentAnchorHex, verifyConsent, type ConsentLedger, type ConsentQuestion, type KeySigner, type BadgeReport, type TransferReadback } from '@qhands/chain';
import { hybridSign, hybridVerifyDetailed, type HybridKeys } from '@qhands/receipt';
import { PROOF_HEADER, encodeProof, freshNonce, proofMessage, PROOF_MAX_TTL_SEC, type AgentProof } from './identity.js';
import { ATTEST_DOMAIN, SERVICE_PATH } from './server.js';

export const PQ_KEY_METADATA = 'qhands.pq_key_sha256';

export interface PayerAgent {
  token: string;
  /** account that holds the EUDemo and signs the x402 payment (sender) */
  fundingAccount: string;
  fundingSigners: KeySigner[];
  /** who signs the identity proof: the token's owner / agent wallet account, or the EVM key bound to the owner by CIS-8 */
  control: { scheme: 'concordium-account'; account: string; signers: KeySigner[] } | { scheme: 'evm-secp256k1'; publicKeyCompressedHex: string; secretKeyHex: string };
  /** the owner account (consent anchors must come from it) */
  ownerAccount: string;
  /** optional post-quantum extra */
  hybridKeys?: HybridKeys;
}

export type HireAgentResult =
  | { status: 'paid'; worker: WorkerChecks; payment: PaymentFacts; attestation: AttestationFacts; response: unknown; requestSha256: string; responseSha256: string }
  | { status: 'consent_required'; question: ConsentQuestion; questionHash: string; anchorDataHex: string; capMicro: string; howTo: string }
  | { status: 'refused'; stage: string; code: string; reason: string; retry?: boolean };

export interface WorkerChecks { token: string; badge: BadgeReport; cardSha256: string; cardPayTo: string; /** the payment wallet the CIS-8004 registry binds to the token (agentWallet) */ registryWallet: string; ownerAccount: string; pqKeyHashOnChain: string | null }
export interface PaymentFacts { tx: string; explorer: string; payer: string; payTo: string; amountMicro: string; asset: string; memo: string; readback: TransferReadback }
export interface AttestationFacts { signatureOk: boolean; ed25519: boolean; mldsa65: boolean; pqKeyMatchesChain: boolean | null }

export interface HireAgentInput {
  endpoint: string;
  workerToken: string;
  task: { url: string; expectedSha256: string };
  maxPriceMicro: bigint;
  /** ISO deadline of the hire (part of the consent question) */
  deadline: string;
  consentTx?: string;
  /** alternative to consentTx: the owner's wallet signature over the exact question (see walletConsentMessage) */
  consentWallet?: { issuedAt: string; signature: unknown };
  consentLedger: ConsentLedger;
  capMicro?: bigint;
  /** a different registry agent than the payer is required unless explicitly allowed (loopback demos are labelled) */
  allowSameAgent?: boolean;
}

/**
 * The official exact scheme with two QHands additions: the PLT transfer carries a memo (G9: the payment names the hire intent), and the
 * gRPC client is the shared QHands client (so machines that reach the node only through the HTTPS relay work too).
 */
export class MemoExactConcordiumScheme extends (ExactConcordiumScheme as any) {
  constructor(signer: unknown, private memo?: string) { super(signer); }
  buildPltTransfer(payTo: string, amount: string, tokenId: string, decimals: number) {
    const ops = [{ [sdk.TokenOperationType.Transfer]: { amount: sdk.TokenAmount.create(BigInt(amount), decimals), recipient: sdk.CborAccountAddress.fromAccountAddress(sdk.AccountAddress.fromBase58(payTo)), ...(this.memo ? { memo: sdk.CborMemo.fromString(this.memo) } : {}) } }];
    return (sdk as any).Transaction.tokenUpdate({ tokenId: sdk.TokenId.fromString(tokenId), operations: sdk.Cbor.encode(ops as any) });
  }
  createGrpcClient() { return getClient(); }
}

/** QHX1:<sha256 of the canonical hire intent>. The intent never holds personal data. */
export function x402Memo(intent: { payerToken: string; workerToken: string; resource: string; task: unknown; nonce: string }): string {
  return 'QHX1:' + sha(JSON.stringify({ v: 1, payerToken: intent.payerToken, workerToken: intent.workerToken, resource: intent.resource, task: intent.task, nonce: intent.nonce }));
}

const refuse = (stage: string, code: string, reason: string, retry?: boolean): HireAgentResult => ({ status: 'refused', stage, code, reason, ...(retry ? { retry } : {}) });
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

export async function hireAgent(payer: PayerAgent, i: HireAgentInput): Promise<HireAgentResult> {
  if (payer.token === i.workerToken && !i.allowSameAgent) return refuse('identity', 'self_dealing', 'the worker agent is the paying agent itself');
  // 1. the worker's badge and card hash, from the chain
  const ag = await readAgent(i.workerToken);
  if (!ag.ok) return refuse('worker_badge', 'registry_unknown', 'registry read failed (this is not a verdict on the agent): ' + ag.error, true);
  if (!ag.value) return refuse('worker_badge', 'not_registered', `token ${i.workerToken} is not registered`);
  const badge = await checkBadge(i.workerToken, { pqKeyMetadataKey: PQ_KEY_METADATA });
  if (badge.state === 'unknown') return refuse('worker_badge', 'registry_unknown', badge.reason, true);
  if (badge.state !== 'valid') return refuse('worker_badge', 'badge_invalid', badge.reason);
  const cardRes = await fetchCard(ag.value.agentUri!);
  const cardSha = sha(cardRes.body);
  if (cardRes.status !== 200 || cardSha !== ag.value.metadataHashHex) return refuse('worker_badge', 'card_hash_mismatch', 'the served card does not hash to the on-chain metadata_hash');
  const card = JSON.parse(cardRes.body.toString('utf8'));
  const cardPayTo: string | undefined = card?.payment?.payTo;
  if (!cardPayTo) return refuse('worker_card', 'no_payment_wallet', 'the worker card does not name a payment wallet');
  // custody check: money goes only to the payment wallet the REGISTRY binds to the token, and the card must name that same wallet
  const registryWallet: string | undefined = (ag.value as { agentWallet?: string | null }).agentWallet ?? undefined;
  const pv = checkPayee({ registryWallet, cardPayTo }, i.workerToken); if (!pv.ok) return refuse(pv.stage, pv.code, pv.reason);
  const worker: WorkerChecks = { token: i.workerToken, badge, cardSha256: cardSha, cardPayTo, registryWallet: registryWallet!, ownerAccount: ag.value.ownerAccount, pqKeyHashOnChain: badge.pqKeyHash };

  // 2. the 402 challenge
  const url = i.endpoint.replace(/\/$/, '') + SERVICE_PATH;
  const reqBody = JSON.stringify(i.task);
  const first = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: reqBody });
  if (first.status !== 402) return refuse('challenge', 'not_402', `expected HTTP 402, got ${first.status}`);
  // client-side spend control: only EUDemo on Concordium testnet, never above our own maximum price
  const intentNonce = freshNonce();
  const memo = x402Memo({ payerToken: payer.token, workerToken: i.workerToken, resource: SERVICE_PATH, task: i.task, nonce: intentNonce });
  const xc = x402Client.fromConfig({ schemes: [{ network: 'ccd:*' as never, client: new MemoExactConcordiumScheme({ accountAddress: AccountAddress.fromBase58(payer.fundingAccount), signer: accountSignerFrom(payer.fundingSigners) }, memo) as never }], spendControls: { maxAmountPerPayment: false, allowedAssets: [{ network: CONCORDIUM_TESTNET_CAIP2 as never, asset: 'EUDemo', maxAmountPerPayment: String(i.maxPriceMicro) }] } });
  const hc = new x402HTTPClient(xc);
  const pr = hc.getPaymentRequiredResponse(n => first.headers.get(n), await first.json().catch(() => undefined));
  const opt: any = pr.accepts?.[0];
  if (!opt || pr.accepts.length !== 1) return refuse('challenge', 'unexpected_options', 'expected exactly one payment option');
  if (opt.payTo !== cardPayTo) return refuse('challenge', 'payto_differs_from_card', `the 402 asks for ${opt.payTo}, the badge-verified card names ${cardPayTo}`);
  { const pc = checkPayee({ registryWallet, cardPayTo, challengePayTo: opt.payTo }, i.workerToken); if (!pc.ok) return refuse(pc.stage, pc.code, pc.reason); }
  if (opt.network !== CONCORDIUM_TESTNET_CAIP2) return refuse('challenge', 'wrong_network', 'the payment network is not Concordium testnet: ' + opt.network);
  if (opt.asset !== 'EUDemo') return refuse('challenge', 'wrong_asset', 'the payment asset is ' + opt.asset);
  if (!/^\d+$/.test(String(opt.amount)) || BigInt(opt.amount) > i.maxPriceMicro) return refuse('challenge', 'over_max_price', `price ${opt.amount} is above the allowed maximum ${i.maxPriceMicro}`);

  // 3. owner consent above the cap
  const cap = i.capMicro ?? consentCapMicro();
  if (consentRequired(opt.amount, cap)) {
    const question: ConsentQuestion = { v: 1, kind: 'hire_agent', agentToken: payer.token, task: `verify-document-hash ${i.task.url} ${i.task.expectedSha256.toLowerCase()}`, wageMicro: String(opt.amount), worker: `agent:${i.workerToken}:${cardPayTo}`, deadline: i.deadline };
    if (i.consentWallet && !i.consentTx) {
      const w = await verifyWalletConsent({ question, issuedAt: i.consentWallet.issuedAt, signature: i.consentWallet.signature as never, ownerAccount: payer.ownerAccount, ledger: i.consentLedger });
      if (!w.ok) return refuse('consent', 'consent_' + w.code, w.reason);
    } else {
    if (!i.consentTx) return { status: 'consent_required', question, questionHash: questionHashHex(question), anchorDataHex: consentAnchorHex(questionHashHex(question)), capMicro: String(cap), howTo: `The wage is above the owner-consent cap. The agent owner (${payer.ownerAccount}) approves by sending RegisterData with the hex above from that account, then call again with consent_tx.` };
    const v = await verifyConsent({ txHash: i.consentTx, question, ownerAccount: payer.ownerAccount, ledger: i.consentLedger });
    if (!v.ok) return refuse('consent', 'consent_' + v.code, v.reason);
    }
  }

  // 4. pay: x402 payload (sponsored V1 transaction, sender-signed) + identity proof bound to it
  const payload = await hc.createPaymentPayload(pr);
  const sender = ((payload as any).payload?.sender ?? (payload as any).payload?.signedTransaction?.header?.sender) as string;
  const binding = { sender, payTo: opt.payTo, amount: String(opt.amount), asset: 'EUDemo', resource: SERVICE_PATH, memo };
  const base = { v: 1 as const, nonce: freshNonce(), expiresAt: Math.floor(Date.now() / 1000) + PROOF_MAX_TTL_SEC - 30, binding };
  let proof: AgentProof;
  if (payer.control.scheme === 'concordium-account') {
    const p0 = { ...base, scheme: 'concordium-account' as const, token: payer.token, controller: payer.control.account };
    proof = { ...p0, signature: await signControl(payer.control.account, proofMessage(p0), payer.control.signers) };
  } else {
    const p0 = { ...base, scheme: 'evm-secp256k1' as const, token: payer.token, controller: payer.control.publicKeyCompressedHex };
    proof = { ...p0, signature: evmPersonalSign(Buffer.from(proofMessage(p0), 'utf8'), payer.control.secretKeyHex).toString('hex') };
  }
  if (payer.hybridKeys) proof.pq = hybridSign(proofMessage(proof), payer.hybridKeys, 'QHANDS-A2A-V1\n');
  const paid = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...hc.encodePaymentSignatureHeader(payload), [PROOF_HEADER]: encodeProof(proof) }, body: reqBody });
  const text = await paid.text();
  let json: any; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  if (paid.status !== 200) return refuse('paid_call', String(json?.code ?? json?.error ?? paid.status), String(json?.message ?? json?.error ?? text.slice(0, 200)), json?.retry === true);

  // 5. read the settlement back from the chain and verify the attestation
  const tx: string = json.settlement?.transaction;
  const rb = await readTransfer(tx);
  const hit = rb.transfers.find(t => t.to === opt.payTo && t.from === sender && t.amountMicro === String(opt.amount) && t.tokenId === 'EUDemo');
  if (!rb.ok || !hit) return refuse('settlement', 'transfer_not_confirmed', 'the settlement transaction does not show the expected EUDemo transfer on chain: ' + safeErr(rb.rejectReason ?? 'no matching TokenTransfer'));
  if ((hit.memo ?? null) !== memo) return refuse('settlement', 'memo_mismatch', `the on-chain transfer memo is ${hit.memo ?? 'empty'}, expected ${memo}`);
  const env = json.attestation;
  const v = hybridVerifyDetailed(env, { domain: ATTEST_DOMAIN });
  const pqChain = worker.pqKeyHashOnChain;
  const attestation: AttestationFacts = { signatureOk: v.ok, ed25519: v.ed25519, mldsa65: v.mldsa65, pqKeyMatchesChain: pqChain ? env?.mldsa65?.pk_sha256 === pqChain : null };
  return { status: 'paid', worker, payment: { tx, explorer: EXPLORER_TX(tx), payer: sender, payTo: opt.payTo, amountMicro: String(opt.amount), asset: 'EUDemo', memo, readback: rb }, attestation, response: json.result, requestSha256: sha(reqBody), responseSha256: sha(text) };
}
void sdk; void canonicalQuestion;
