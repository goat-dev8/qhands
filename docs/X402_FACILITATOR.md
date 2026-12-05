# QHands x402 facilitator (Concordium testnet)

Hosted at `https://qhands-api.onrender.com/x402/facilitator` (`GET /supported`, `POST /verify`, `POST /settle`). It is built on `@x402/concordium` (exact scheme, EUDemo PLT) and pays the fee as **sponsor** with the API's existing sponsor account (cred 1). No new copy of that key exists. Code: `apps/worker-agent/src/facilitator.ts`.

## What a payment must pass
The scheme's own verification (`@x402/concordium` exact): network, asset, amount, payTo, signature and expiry of the payer-signed sponsored PLT transfer. Settlement sends that exact transaction. QHands adds the following on top:
- **Payer identity before any work:** the paid service checks the paying agent's CIS-8004 badge (finalized registry read, card hash = on-chain `metadata_hash`, registry module = CIS-8004 module) and a controller proof bound to the exact payment (sender, payTo, amount, asset, resource, memo), with single-use nonces.
- **Task memo:** the payer puts `QHX1:<sha256 of the task intent>` into the transfer and signs it in the controller proof. The service refuses a malformed memo before charging, and the payer refuses the result if the settled transaction carries another memo.
- **Payee check:** the payer pays only the wallet named in the worker's badge-verified card (`payment.payTo`), only EUDemo on testnet, and never more than its own maximum.
- **Charge only on success:** settlement happens after the work succeeded. A failed fetch or bad request is answered with "Nothing was charged".

## Sponsor safeguards
`SponsorBudget`: a per-payer and a global sponsored-fee cap per day, checked before every settle; every settled transaction's sponsor cost is recorded. The hosted MCP `hire_agent` adds a cap of 0.2 EUDemo per hire and 20 hires per day.

Testnet only. EUDemo is a test token.

## The nine facilitator checks (Concordium workshop checklist) and where each one lives
The checks are done by the scheme library's facilitator (`@x402/concordium`, exact scheme, v2.33.0) before anything is sponsored or settled. The error codes below are the ones that library returns, so each can be seen refusing a bad payment.

| # | Check | Refusal codes in the library | Also checked by QHands |
|---|---|---|---|
| 1 | Sender | `invalid_sender_address`, `on_chain_sender_mismatch` | the payer's account must control its registry token (owner or registered agent wallet) |
| 2 | Sponsor address | `sponsor_mismatch` | the sponsor is our own sponsor account, set in config |
| 3 | Price | `amount_mismatch`, `invalid_token_amount` | the payer refuses to pay more than its own maximum |
| 4 | Recipient | `recipient_mismatch`, `on_chain_recipient_mismatch` | payee = registry payment wallet = card `payTo` = 402 `payTo` (`checkPayee`) |
| 5 | Exact amount | `amount_mismatch`, `invalid_amount_format`, `invalid_token_amount_decimals` | settlement readback must show the exact EUDemo transfer |
| 6 | Right token | `token_id_mismatch`, `asset_type_mismatch` | only EUDemo on testnet |
| 7 | Single transfer | `invalid_token_operations`, `invalid_token_transfer` | readback must show exactly the one expected transfer |
| 8 | Expiry | `expired`, `invalid_expiry_field` | the paid service answers within its own 300 s window |
| 9 | Signature | `invalid_sender_signature` | the controller proof binds the payer, payee, amount and `QHX1:` task memo |

The split between "price" and "exact amount" follows our reading of the checklist; the library implements both through the amount comparison.

## The four sponsor safeguards
1. **Check the transaction before signing it.** The facilitator verifies the payer-signed transaction (checks above) and only then sponsors and settles it; the sponsor never signs a transaction taken from a frontend or an agent without that verification.
2. **Protect the keys.** The sponsor key is a Render secret environment variable of `qhands-api`, never in the repository (a secret scan runs before every push and was run over the full history before the repository was made public) and never in a frontend.
3. **Rate-limit.** `SponsorBudget` (per payer and global, per day) is checked before every settle; the hosted `hire_agent` adds a price cap (0.2 EUDemo) and a daily count (40); the public demo is capped at 30 runs a day.
4. **Watch the balance.** The sponsor balance is read by hand and topped up from our own testnet accounts. There is no automatic top-up and no alert yet; this is a known gap, not a claim.

## Code map: each facilitator check and each sponsor safeguard, with file and line
Line numbers are for the commit that adds this section; the tests listed in each file are the first place to look if a line moves.

The nine rules are enforced by the `@x402/concordium` 2.33.0 exact-scheme facilitator that `apps/worker-agent/src/facilitator.ts` wraps (the list of them is `NINE_CHECKS`, `facilitator.ts:15-25`; the facilitator object is built at `facilitator.ts:31-38`). QHands adds its own check on the client and server side for the rules that matter to a payer.

| # | Rule (library order) | Where QHands relies on or repeats it |
|---|---|---|
| 1 | Transaction version: V1 sponsored format | `facilitator.ts:16` (rule list), `facilitator.ts:31-38` (library facilitator, sponsored V1 signer) |
| 2 | Sender identity | `apps/worker-agent/src/server.ts:99-100`: the payer's registry proof must name the account that pays; `verifyAgentProof` in `apps/worker-agent/src/identity.ts` |
| 3 | Sponsor identity = our sponsor | `facilitator.ts:17`, `facilitator.ts:33-34` (sponsor key from config, `packages/chain/src/config.ts:38-39`) |
| 4 | Recipient = `payTo` | `packages/chain/src/payee.ts:7` (`checkPayee`), called at `apps/worker-agent/src/client.ts:97` (registry wallet vs card) and `client.ts:114` (vs the 402 challenge) |
| 5 | Exact amount | `apps/worker-agent/src/client.ts:117` (never pays above its own maximum, refuses a non-integer amount); readback `client.ts:149` (`readTransfer`) |
| 6 | Asset type: EUDemo only | `facilitator.ts:20`; `apps/worker-agent/src/server.ts:78` (route price is `{ amount, asset }`) |
| 7 | Expiry | `apps/worker-agent/src/server.ts:78` (`maxTimeoutSeconds: 300`); rule list `facilitator.ts:21` |
| 8 | Sender signature | `facilitator.ts:22` (library checks it against the sender account's on-chain credentials); QHands also binds the `QHX1:` memo: `identity.ts:23` (`X402_MEMO_RE`), `server.ts:100` |
| 9 | Payload safety: one transfer, sponsor not a party | `facilitator.ts:23`; readback of exactly one transfer at `client.ts:149` |

The earlier table in this file groups the same nine rules by topic; this one follows the library's own order.

| Sponsor safeguard | Code |
|---|---|
| 1. Check the transaction before signing it | `facilitator.ts:50` (budget check then library verify, then settle) and `facilitator.ts:70` (HTTP `/settle`) |
| 2. Protect the keys | sponsor key read only from config / Render secret env: `facilitator.ts:33`, `packages/chain/src/config.ts:38-39`; repository secret scan `scripts/secret-scan.ts` |
| 3. Rate-limit | `packages/chain/src/sponsor.ts:40` (`SponsorBudget`), `:55` (`assertAllowed`, per payer and global), `:62` (`record`); hosted `hire_agent` cap and daily count `apps/mcp/src/hosted.ts:32-38`; public demo cap `apps/api/src/demo/demo.ts:55` |
| 4. Watch the balance | no code: the balance is read by hand (a known gap, see above) |

## Who pays, and a zero-CCD payer
x402 payments are sponsored, so the payer needs EUDemo but no CCD for fees. Today the paying agent account (1716's `46Fcp…`) happens to hold 20,000 CCD from a public testnet distribution account. Showing a payer with a 0 CCD balance needs a new, separate agent registration; that is an owner decision and has not been done.

## Payer identity is required, and any badge works
The paid service verifies the paying agent's registry badge and owner binding for every call (`verifyAgentProof`): the token is registered and Active, the signer controls it, the card hash equals the on-chain metadata hash and the badge block names this token and owner. Nothing in that check assumes a team token. A non-team agent with a valid badge is accepted by the same code; we have not contacted or paid any third party.
