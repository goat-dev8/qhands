/**
 * LIVE (testnet): QHands agent 1716 as a BUYER. It buys ONE paid check over x402 from another team's registry agent (token 1476),
 * independently operated. This is QHands paying, not a third party using QHands.
 *
 *   npx tsx scripts/buy-outside-agent-live.ts            # dry run: reads the seller's 402 and runs every pre-payment check, pays nothing
 *   npx tsx scripts/buy-outside-agent-live.ts --pay      # pays once (native CCD, fee sponsored by the seller) and records evidence
 *
 * Spend controls (client side, before anything is signed): testnet only, native CCD only, exactly one payment option, price <= 0.1 CCD.
 * Route: the open route /api/x402/check-payee. The seller's gated route (/agent-check-payee) requires owner == agentWallet == payer
 * and an anchored spend mandate; 1716's owner (3a822p…) and payment wallet (4oxg…) are separate accounts by design, so the gate
 * would refuse 1716. The open route runs the same gate in "optional" mode: it sells and reports buyer.verified:false. We say so.
 * The payee checked is our own (the 1716 payment wallet, name "QHands"): no stranger is probed.
 */
import { x402Client, x402HTTPClient, ExactConcordiumScheme, CONCORDIUM_TESTNET_CAIP2 } from '../apps/worker-agent/src/x402-buyer-deps.js';
import { AccountAddress, TransactionHash } from '@concordium/web-sdk';
import { roleAddress, roleSigner, accountSignerFrom, getClient, readAgent, withRetry, safeErr, EXPLORER_TX } from '@qhands/chain';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '@qhands/chain';

/** The seller's HTTPS base URL, given by the operator (OUTSIDE_SELLER_BASE). Not stored in this repo or in the evidence: the registry token and the on-chain transaction identify the seller. */
const SELLER = (process.env.OUTSIDE_SELLER_BASE ?? '').replace(/\/$/, '');
if (!/^https:\/\//.test(SELLER)) { console.error('Set OUTSIDE_SELLER_BASE to the seller HTTPS base URL (testnet seller of registry token 1476).'); process.exit(2); }
const SELLER_TOKEN = '1476';
const MAX_MICRO = 100_000n; // 0.1 CCD: abort above this
const PAY = process.argv.includes('--pay');
const REREAD = process.argv.find(a => a.startsWith('--reread='))?.slice(9); // read an existing payment back (no new payment)
const LABEL = 'QHands agent 1716 bought a paid check from a separately operated registry agent (token 1476, run by another team) over x402';

class BuyerScheme extends (ExactConcordiumScheme as any) {
  constructor(signer: unknown) { super(signer); }
  createGrpcClient() { return getClient(); }
}
const microOf = (c: any): string => typeof c === 'bigint' || typeof c === 'string' || typeof c === 'number' ? String(c) : String(c?.microCcdAmount ?? c?.value ?? c);
const unb64 = (s: string) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));
const out: Record<string, unknown> = { label: LABEL, network: 'concordium-testnet', mode: REREAD ? 'reread' : PAY ? 'pay' : 'dry-run', buyerToken: '1716', sellerToken: SELLER_TOKEN, route: '/api/x402/check-payee (open route, buyer gate optional)' };
const abort = (stage: string, why: string): never => { console.error(JSON.stringify({ status: 'aborted', stage, why })); process.exit(2); };

try {
  // 0. buyer: 1716's own funding account (the one that pays in every hire), payee: 1716's payment wallet
  const buyer = await roleAddress('agent');
  const me = await readAgent('1716'); const payee = me.ok ? me.value?.agentWallet : null; if (!payee) abort('buyer', '1716 has no agentWallet on the registry');
  out.buyerAccount = buyer; out.payee = payee; out.payeeName = 'QHands';

  // 1. the seller is a registry agent: read token 1476 from the chain ourselves
  const sr = await readAgent(SELLER_TOKEN);
  const sv = sr.ok ? sr.value : null;
  if (!sv || sv.status !== 'Active') abort('seller', `token ${SELLER_TOKEN} is not an Active registry agent: ${sr.ok ? sv?.status ?? 'unknown' : sr.error}`);
  out.sellerRegistry = { status: sv!.status, ownerAccount: sv!.ownerAccount, agentWallet: sv!.agentWallet ?? null, registryContract: '<12802,0>' };

  // 2. the seller's 402
  const url = `${SELLER}/api/x402/check-payee?payee=${encodeURIComponent(payee!)}&name=QHands`;
  out.resource = '/api/x402/check-payee?payee=<1716 payment wallet>&name=QHands';
  const first = await fetch(url);
  if (first.status !== 402) abort('challenge', `expected 402, got ${first.status}`);
  const hdr = first.headers.get('payment-required'); if (!hdr) abort('challenge', 'no PAYMENT-REQUIRED header');
  const challenge = unb64(hdr!);
  const acc = challenge.accepts ?? [];
  if (acc.length !== 1) abort('challenge', `expected exactly one payment option, got ${acc.length}`);
  const opt = acc[0];
  if (opt.scheme !== 'exact') abort('challenge', 'scheme is not exact');
  if (opt.network !== CONCORDIUM_TESTNET_CAIP2) abort('challenge', `network is ${opt.network}, not Concordium testnet`);
  if (String(opt.asset).toUpperCase() !== 'CCD') abort('challenge', `asset is ${opt.asset}, expected native CCD`);
  if (!/^\d+$/.test(String(opt.amount)) || BigInt(opt.amount) > MAX_MICRO) abort('challenge', `price ${opt.amount} micro CCD is above our maximum ${MAX_MICRO}`);
  out.quote = {
    scheme: opt.scheme, network: opt.network, maxTimeoutSeconds: opt.maxTimeoutSeconds, amountMicro: String(opt.amount), asset: opt.asset, payTo: opt.payTo, feePayer: opt.extra?.feePayer, buyerGate: challenge.buyerGate ?? null };
  out.payToVsRegistry = { payToIsSellerOwner: opt.payTo === sv!.ownerAccount, payToIsSellerAgentWallet: opt.payTo === (sv!.agentWallet ?? null), payToIsFeePayer: opt.payTo === opt.extra?.feePayer };
  if (!PAY && !REREAD) { console.log(JSON.stringify({ status: 'dry-run-ok', ...out }, null, 1)); process.exit(0); }

  // 3. pay once
  let tx: string | undefined = REREAD;
  if (!REREAD) {
  const xc = x402Client.fromConfig({ schemes: [{ network: 'ccd:*' as never, client: new BuyerScheme({ accountAddress: AccountAddress.fromBase58(buyer), signer: accountSignerFrom([roleSigner('agent')]) }) as never }],
    spendControls: { maxAmountPerPayment: false, allowedAssets: [{ network: CONCORDIUM_TESTNET_CAIP2 as never, asset: 'CCD', maxAmountPerPayment: String(MAX_MICRO) }] } });
  const hc = new x402HTTPClient(xc);
  const pr = hc.getPaymentRequiredResponse(n => first.headers.get(n), challenge);
  const payload = await hc.createPaymentPayload(pr);
  const paid = await fetch(url, { headers: { ...hc.encodePaymentSignatureHeader(payload), 'X-Buyer-Agent': '1716' } });
  const text = await paid.text(); let body: any; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
  const prHdr = paid.headers.get('payment-response'); const settle = prHdr ? unb64(prHdr) : null;
  out.http = { status: paid.status, paymentResponse: settle, deliveredCheck: body?.result ?? body?.check ?? null, buyer: body?.buyer ?? null };
  tx = settle?.transaction ?? body?.settlement?.transaction ?? body?.tx_hash ?? body?.payment?.tx;
  if (paid.status !== 200 || !tx) { out.result = 'not_delivered'; writeOut(); console.error(JSON.stringify({ status: 'not_delivered', http: paid.status, tx: tx ?? null, body })); process.exit(1); }
  }

  // 4. read the settlement back from the chain (native CCD transfer)
  const item: any = await withRetry(() => getClient().getBlockItemStatus(TransactionHash.fromHexString(tx!)), { label: 'blockItemStatus' });
  const sum = item.outcome?.summary ?? {};
  const ev = sum.transfer?.tag === 'Transferred' ? sum.transfer : (sum.events ?? []).find((e: any) => e.tag === 'Transferred');
  const addr = (a: any) => String(a?.address ?? a ?? '');
  const micro = ev ? String(ev.amount?.microCcdAmount ?? ev.amount?.value ?? ev.amount) : null;
  const from = addr(sum.sender); const to = ev ? addr(ev.to) : null;
  const readback = { status: item.status, blockHash: item.outcome?.blockHash ? String(item.outcome.blockHash) : null, type: String(sum.transactionType ?? sum.type ?? ''), from, to, amountMicro: micro, senderPaidFeeMicro: sum.cost != null ? microOf(sum.cost) : null,
    sponsor: sum.sponsor ? { account: addr(sum.sponsor.sponsor), feeMicro: microOf(sum.sponsor.cost) } : null,
    matches: !!ev && item.status === 'finalized' && from === buyer && to === opt.payTo && micro === String(opt.amount) };
  if (REREAD) out.priorRunEvidence = 'evidence/buy-outside-agent-2026-12-04T23-33-26-349Z.json (the run that paid; its readback parser was fixed afterwards, this file re-reads the same transaction)';
  out.tx = tx; out.explorer = EXPLORER_TX(tx!); out.readback = readback;

  // 5. the seller's own sales list
  const sales: any = await (await fetch(`${SELLER}/api/x402/sales`)).json();
  const row = (sales.sales ?? []).find((r: any) => r.tx_hash === tx) ?? null;
  out.sellerSalesEntry = row; out.sellerSalesCount = sales.count ?? null;
  out.result = readback.matches && row ? 'paid_delivered_and_confirmed' : 'paid_check_readback';
  const f = writeOut();
  console.log(JSON.stringify({ status: out.result, tx, explorer: out.explorer, readback, sellerSalesEntry: row, evidence: f }, null, 1));
  process.exit(readback.matches ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }

function writeOut(): string {
  const f = resolve(REPO_ROOT, `evidence/buy-outside-agent-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), ...out }, (_k, v) => typeof v === 'bigint' ? String(v) : v, 1)); return f;
}
