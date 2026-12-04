/**
 * Custody check for paying another agent: money goes only to the payment wallet the CIS-8004 registry binds to the target token (agentWallet).
 * The card must name that wallet and so must the HTTP 402 challenge. Used by hire_agent and shown live on /attack.
 */
export interface PayeeFacts { registryWallet: string | null | undefined; cardPayTo: string | null | undefined; challengePayTo?: string | null }
export type PayeeVerdict = { ok: true } | { ok: false; stage: 'worker_card' | 'challenge'; code: 'no_registry_wallet' | 'no_payment_wallet' | 'card_payto_not_registry_wallet' | 'payto_differs_from_card' | 'payto_not_registry_wallet'; reason: string };
export function checkPayee(f: PayeeFacts, token: string): PayeeVerdict {
  if (!f.registryWallet) return { ok: false, stage: 'worker_card', code: 'no_registry_wallet', reason: `the registry names no payment wallet (agentWallet) for token ${token}` };
  if (!f.cardPayTo) return { ok: false, stage: 'worker_card', code: 'no_payment_wallet', reason: 'the card does not name a payment wallet' };
  if (f.cardPayTo !== f.registryWallet) return { ok: false, stage: 'worker_card', code: 'card_payto_not_registry_wallet', reason: `the card asks to be paid at ${f.cardPayTo}, the registry binds ${f.registryWallet} to token ${token}` };
  if (f.challengePayTo !== undefined && f.challengePayTo !== f.cardPayTo) return { ok: false, stage: 'challenge', code: 'payto_differs_from_card', reason: `the 402 asks for ${f.challengePayTo}, the badge-verified card names ${f.cardPayTo}` };
  if (f.challengePayTo !== undefined && f.challengePayTo !== f.registryWallet) return { ok: false, stage: 'challenge', code: 'payto_not_registry_wallet', reason: `the 402 asks for ${f.challengePayTo}, the registry binds ${f.registryWallet} to token ${token}` };
  return { ok: true };
}
