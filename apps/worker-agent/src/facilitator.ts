/**
 * QHands x402 facilitator for Concordium testnet: verifies and settles `exact` payments AND sponsors the fee (V1 sponsored transaction).
 * It wraps the official `@x402/concordium` facilitator scheme, which enforces nine rules before it signs as sponsor. See docs/X402_FACILITATOR.md.
 * On top, this service adds a per-payer daily sponsor budget (SponsorBudget) so a payer cannot burn the sponsor account.
 *
 * Endpoints (the x402 facilitator HTTP API): GET /supported, POST /verify, POST /settle.
 */
import { Hono } from 'hono';
import { x402Facilitator } from '@x402/core/facilitator';
import { ExactConcordiumScheme } from '@x402/concordium/exact/facilitator';
import { CONCORDIUM_TESTNET_CAIP2, toConcordiumFacilitatorSigner } from '@x402/concordium';
import { SponsorBudget, sponsorAccount, summarizeTx, safeErr, defaultConfig, accountKeyHex, TESTNET } from '@qhands/chain';

/** The nine rules of the Concordium `exact` scheme, as enforced by @x402/concordium 2.33.0 before the sponsor signature is added. */
export const NINE_CHECKS = [
  ['1', 'transaction version', 'Must be the V1 sponsored format and deserialise from JSON'],
  ['2', 'sender identity', 'header.sender equals payload.sender and is valid base58'],
  ['3', 'sponsor identity', 'header.sponsor.account equals the facilitator\'s own address'],
  ['4', 'transfer destination (recipient)', 'recipient equals PaymentRequirements.payTo'],
  ['5', 'amount (exact match)', 'transfer amount equals PaymentRequirements.amount exactly'],
  ['6', 'asset type (token)', 'TokenUpdate with the matching token id (here EUDemo); CCD transfers are refused for a PLT price'],
  ['7', 'expiry', 'in the future and at most 10 minutes ahead'],
  ['8', 'sender signature', 'verified cryptographically against the sender account\'s on-chain credentials'],
  ['9', 'payload safety (single transfer)', 'exactly one operation; the sponsor is neither sender nor recipient'],
] as const;

export interface FacilitatorOptions { budget?: SponsorBudget; requireFinalization?: boolean; network?: string }

export async function createFacilitator(o: FacilitatorOptions = {}) {
  const cfg = defaultConfig();
  const sponsor = await sponsorAccount(cfg);
  // hosted: the sponsor role key from QHANDS_CRED_KEY_1 (the same single copy the API already holds); locally derived from the seed
  const key = accountKeyHex(cfg.sponsorIdentity, cfg.sponsorCred, cfg);
  const signer = toConcordiumFacilitatorSigner(sponsor.address, key, { host: TESTNET.host, port: TESTNET.port, useTls: true });
  const network = o.network ?? CONCORDIUM_TESTNET_CAIP2;
  const facilitator = new x402Facilitator().register(network as never, new ExactConcordiumScheme({ signer, requireFinalization: o.requireFinalization ?? true }));
  const budget = o.budget ?? new SponsorBudget();
  return { facilitator, budget, sponsorAddress: sponsor.address, network };
}

const payerOf = (p: any): string | undefined => p?.payload?.sender ?? p?.payload?.signedTransaction?.header?.sender;

/** The facilitator as an in-process FacilitatorClient (same budget and safeguards as the HTTP service), for a resource server in the same process. */
export function localFacilitatorClient(f: Awaited<ReturnType<typeof createFacilitator>>) {
  return {
    getSupported: () => f.facilitator.getSupported(),
    verify: (p: any, r: any) => f.facilitator.verify(p, r),
    settle: async (p: any, r: any) => {
      const payer = payerOf(p);
      f.budget.assertAllowed({ agent: payer });
      const res: any = await f.facilitator.settle(p, r);
      if (res?.success && res.transaction) { try { const s = await summarizeTx(res.transaction); f.budget.record({ agent: payer }, BigInt(s.sponsorCostMicro)); } catch { /* recorded later */ } }
      return res;
    },
  };
}

/** The HTTP service. `fetch`-compatible, so it can be mounted in tests without a socket. */
export function createFacilitatorApp(f: Awaited<ReturnType<typeof createFacilitator>>) {
  const app = new Hono();
  app.get('/health', c => c.json({ ok: true, service: 'qhands-x402-facilitator', network: f.network, sponsor: f.sponsorAddress }));
  app.get('/supported', async c => c.json(await f.facilitator.getSupported()));
  app.post('/verify', async c => {
    const { paymentPayload, paymentRequirements } = await c.req.json();
    try { return c.json(await f.facilitator.verify(paymentPayload, paymentRequirements)); } catch (e) { return c.json({ isValid: false, invalidReason: 'verify_error', invalidMessage: safeErr(e) }, 400); }
  });
  app.post('/settle', async c => {
    const { paymentPayload, paymentRequirements } = await c.req.json();
    const payer = payerOf(paymentPayload);
    try { f.budget.assertAllowed({ agent: payer }); } catch (e) { return c.json({ success: false, errorReason: 'sponsor_budget_exceeded', errorMessage: (e as Error).message, transaction: '', network: f.network }, 429); }
    try {
      const r: any = await f.facilitator.settle(paymentPayload, paymentRequirements);
      if (r?.success && r.transaction) { try { const s = await summarizeTx(r.transaction); f.budget.record({ agent: payer }, BigInt(s.sponsorCostMicro)); } catch { /* the fee is recorded on the next successful read */ } }
      return c.json(r);
    } catch (e) { return c.json({ success: false, errorReason: 'settle_error', errorMessage: safeErr(e), transaction: '', network: f.network }, 400); }
  });
  return app;
}
