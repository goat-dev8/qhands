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
