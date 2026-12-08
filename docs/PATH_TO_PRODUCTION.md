# Path to production

QHands runs on Concordium **testnet** with the EUDemo test token. Nothing here is live on mainnet. Each step says what is done today and what is still needed.

Dates for Concordium features are **Concordium's announced targets**, not QHands promises. Where a date comes from our own tracking rather than a Concordium publication, the line says so. A line is marked "to confirm" where the mechanism is not yet documented.

The money rule today and tomorrow: **The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. For custody v3 tasks (every new task) there is no hirer key on the escrow, so a hirer, worker and one verifier colluding (E4b) cannot be assembled; what remains is the worker and both verifier services colluding, and Protocol-Level Locks are the end state. For custody v1 and v2 tasks E4b is still open (disclosed).**


---

## 1. Mainnet registry and contract

- **Registry.** Register each production agent in the mainnet CIS-8004 registry, index `<10082,0>` (the testnet registry is `<12802,0>`). Registration is sponsored, so the agent owner needs no CCD.
- **CIS-8 (key binding).** Mainnet CIS-8 is `<10081,0>`.
- **Contract.** Deploy `qhands_policy` to mainnet, set the verifier, and point `config/deployment.json` at the mainnet instance. The code reads either network; the registry and identity indices change with the network. Testnet today: new tasks run on `<13232,0>`.
- **Badge re-check.** Repeat the badge flow against the mainnet registry before any real money moves.

### 1.1 What switching to mainnet changes

**Testnet stays the primary deployment.** Nothing of QHands is deployed on mainnet today: no contract, no registry entry, no escrow and no account. A mainnet account itself needs a verified identity from a mainnet identity provider, so even the first mainnet transaction waits for a real identity. `npx qhands-verify claims --network mainnet --dry` (after publish) prints, check by check, what would pass on mainnet today and what needs a deploy; it only reads.

| Part | Testnet today | Mainnet |
|---|---|---|
| Agent registry (CIS-8004) | `<12802,0>` | `<10082,0>`. Token ids differ per network, so agent 1716 is registered again; the mainnet token 1716 belongs to another registrant. |
| CIS-8 key binding | `<12801,0>` | `<10081,0>` |
| Policy contract | `qhands_policy` at `<13232,0>` (new tasks) and `<13225,0>` | Deployed again from the same module, verifier set, `config/deployment.json` pointed at it |
| Business identity of the agent owner | Test IDP (Business), a simulated issuer | Global FinReg, a real company check |
| Worker identity | Testnet identity provider, Verify & Access V1 | Mainnet identity provider, same Verify & Access flow |
| Wage token | EUDemo (test PLT, allow-listed, no value) | A mainnet PLT (a regulated euro token once an issuer agreement exists, section 10) |
| Fee sponsor | Team sponsor account, testnet CCD | A funded mainnet sponsor account with a daily cap and monitoring |

**One-time costs, measured on testnet** (fees in CCD from `config/deployment.json` and `evidence/`; mainnet fees follow the same energy rules but are not measured): module deploy 574.19 CCD (first module) and 613.99 CCD (A2A module); contract init 9.48 and 9.49 CCD; agent registration 19.86 CCD (`register_agent`); CIS-8 key binding 18.44 CCD (`registerExternalKey`) plus 27.58 CCD (`setExternalReference`). On mainnet one module deploy and one init are enough.

**What Simple PLL (27 January 2027, Concordium's announced target) removes.** The per-task escrow account and its four-key co-signing: the wage would sit in a lock whose recipients are only the worker and the hirer, with `send` granted to the 2-of-2 verifier account (section 2.1). That also removes the escrow account creation step and the worker's pre-signed refund. Lock fees are not measured yet (to confirm on testnet protocol version 11).

## 2. Protocol-Level Locks (PLL)

The end state for E4b. Today the contract's decision is enforced by our verifier services, not by the protocol.

| Milestone | Date | Status |
|---|---|---|
| Testnet protocol version 11 (announced for mid-December 2026) | Concordium's announced target | **Not live.** The testnet was still on protocol version 10 when we last checked (6 December 2026). We claim nothing until `protocolVersion == 11` and a lock transaction is live on testnet. |
| Simple PLL on mainnet | **27 January 2027** (Concordium's announced target) | Planned. |
| Enhanced PLL on mainnet (the contract returns allow or deny for each lock function) | **March 2027** (our tracking; no written protocol date in our sources) | Planned. |

### 2.1 Field-by-field mapping for Simple PLL

Source: `@concordium/web-sdk` 13.0.0-alpha.3 lock types, and the pinned sponsor example. Rows marked **to confirm** depend on behaviour that the sources do not document. They stay marked until a live test shows the behaviour.

| PLL field or operation | Meaning (from the SDK) | QHands mapping |
|---|---|---|
| `recipients`: `any` or an account list | Accounts that may receive funds from the lock | `[worker account, hirer account]`, set when the lock is created at accept. No third-party payout. |
| `expiry` | Time the lock expires. The chain caps it with `maxLockDuration`. Operations on an expired lock fail. | Task deadline plus 24 hours. **To confirm:** what happens to funds at expiry (auto-release to the owner, or locked until a release). |
| `grants`: accounts with roles `fund`, `send`, `release`, `cancel` | Capabilities per account | `fund`: hirer. `send`: a 2-of-2 account {verifier A, verifier B}. `release`: refund to the owner. `cancel`: none. Under Simple, any one granted account acts alone, so the `send` holder is the security question. |
| `tokens` | Tokens that may be funded into the lock | `[EUDemo]` on testnet. |
| `keepAlive` | Keep the lock after all funds are released | `false` (one lock per task). |
| `memo`, `metadata` | Free text and typed metadata | Task id and the `qhands_policy` instance, so the watcher and the lock line up. |
| `LockFund` | Moves the sender's tokens into the lock | Hirer funds the wage. |
| `LockSend` | Sends locked tokens to an eligible recipient | Release to the worker. |
| `LockRelease` | Releases locked tokens to the account that owns the lock | Refund to the hirer. |
| `LockCancel` | Cancels the lock | No use. |
| What Simple does not do | No contract call | The contract decision stays a policy under Simple. Enhanced is the contract-authenticated version. |

What Simple closes for E4b: with `send` granted only to the 2-of-2 {verifier A, verifier B} account, neither hirer nor worker can pay anything from the lock, so hirer + worker + one verifier cannot move the wage. What it does not close: both verifiers paying the worker without a decision. Only Enhanced closes that, because the contract would authenticate the release.

---

## 3. Identity

- **Workers (personal).** Age 18+ and country of residence, proved from the Concordium Browser Wallet with Verify & Access V1. On mainnet, the same flow needs the mainnet identity provider and a legal review of the residence attribute.
- **Agent owners and businesses.** The business route is **two facts, stated together**:
  - On **testnet**, Concordium's team advised on 3 December 2026 to use Test IDP (Business). This is a simulated issuer where any company details can be entered. The identity is self-entered, not checked against a company register.
  - On **mainnet**, the same flow uses Global FinReg. Mainnet onboarding needs a real company owner. Concordium's announced mainnet onboarding is about 24 hours (as recorded in our notes). The Global FinReg testnet page returned 404 on 3 and 5 December 2026.
- **Identity provider index.** Global FinReg is index 3 on mainnet and index 4 on testnet, as recorded in our notes. Each network has its own indices.
- **The allow-list on EUDemo.** Replaced by real identity checks on mainnet.

## 4. Keys

Three kinds of key, each held differently:

| Key | Today (testnet) | Production |
|---|---|---|
| Worker keys (custody v2: worker and worker B) | Made in the worker's browser for each accepted task (the worker-held keys run). For TEAM DEMO workers the team holds them. | The Concordium wallet SDK in the worker's own app, or a key-management service such as Dfns (wallet as a service, MPC; Concordium is listed as a supported network). |
| Agent key and sponsor key | Held by the API host as Render secrets. | Separate key host, not the API process. |
| Verifier A and verifier B | Each verifier holds one escrow key. The live `/health` reports them as two services, each with its own host and HMAC secret. `docs/HOSTING.md` still describes one verifier service holding both keys; the two descriptions are being reconciled. Keys are encrypted at rest. | Verifier B held by an independent party (see 5). Keys in an HSM or cloud KMS. |

Options we have looked at and not used: the Tether WDK module for Concordium (beta; its own docs say its agent skills do not isolate keys from the agent's tools, so signing authorisation must be enforced outside the model); Concordium Signer, which Concordium lists on its roadmap for February 2027 as secure signing for agents, with keys kept away from the agent's harness (an announced target).

## 5. Verifiers and hosting

- **Verifier B by an independent party.** Today both verifiers are run by the team, on separate hosts with separate secrets. In production, verifier B is run by a named independent party, for example an audit firm or the hirer's insurer. Not yet arranged.
- **Hosts.** The API, each verifier and the escrow factory run on separate production hosts, with persistent Postgres (the free tier is not production). Monitored balances for the sponsor and the policy verifier. Rate limits on task creation. Backups and a public status page.
- **Key layout.** [docs/KEY_MAP.md](KEY_MAP.md).
- **State.** The free Postgres database expires on 3 January 2027. Hosted state is lost after that date.

## 6. Costs and sponsor economics

- **Measured on testnet, per transaction.** Hosted custody v3 hire `T-5fefb6d5fb` (6 December 2026), each fee read from the public wallet-proxy (`/v0/submissionStatus/<tx>`, fields `cost` and `sponsor.cost`); the read is committed as [`docs/evidence/per-hire-fees-T-5fefb6d5fb.json`](evidence/per-hire-fees-T-5fefb6d5fb.json):

  | Step | Transaction | Fee (CCD) | Paid by |
  |---|---|---:|---|
  | post_task | [`3c0a86ec…`](https://ccdexplorer.io/testnet/transaction/3c0a86ec4cda72e538e89b441cb6656becc447d2c820e93c0afb105d6e1b14ce) | 20.774303 | sponsor |
  | accept | [`d2e357ac…`](https://ccdexplorer.io/testnet/transaction/d2e357ac1a7c073a9f1371fbae67b6823a1c3bb2bb07cc45f2c9b4e5ab29211a) | 13.240072 | sponsor |
  | escrow account creation | [`dc9d5478…`](https://ccdexplorer.io/testnet/transaction/dc9d5478f30fb909c9fa32be5a35e5c32bc0858929f612b60e68e0f3902052c1) | 0 | no fee (credential deployment) |
  | wage lock (EUDemo to escrow) | [`bfbaf11b…`](https://ccdexplorer.io/testnet/transaction/bfbaf11bed94d522fec7a7307c628c9f85133481c184d0f8fedd2b73b648721f) | 8.311823 | sponsor |
  | submit_proof | [`0fbf358b…`](https://ccdexplorer.io/testnet/transaction/0fbf358be109c1f9c730e85d2f90d0826b310ccf11336cd291cc136bc086fa07) | 14.406459 | sponsor |
  | attest_release | [`d9e5b601…`](https://ccdexplorer.io/testnet/transaction/d9e5b601e3423ac527ff28c12f5041d7772effe9e1bb32e8b2b4d723a03de637) | 19.334708 | policy verifier (its own fee) |
  | release (EUDemo to worker, keys 0,1,2,3) | [`6e2c934d…`](https://ccdexplorer.io/testnet/transaction/6e2c934dbdd56598286804ea5e68183ac7066d6c5394a33b5bf1f81bbd06314b) | 12.315369 | sponsor |
  | receipt anchor (HND1) | [`a0b2fd19…`](https://ccdexplorer.io/testnet/transaction/a0b2fd195bc2c09d559f6a6825abc0255ef8c7323bd8191d4a549f96af4cb283) | 6.651560 | sponsor |
  | **Total** | 8 transactions | **95.034294** | 75.699586 sponsor, 19.334708 verifier |

  The worker record (`record_worker`) is made once per worker and is not counted. An earlier, uncommitted read of a custody v1 hire on 4 December 2026 gave about 76.6 CCD; the table above replaces it.
- **In euros, as an estimate.** At **0.00236473 EUR per CCD** (CoinGecko `simple/price`, `concordium`/`eur`, read on 4 December 2026: <https://api.coingecko.com/api/v3/simple/price?ids=concordium&vs_currencies=eur>), 95.03 CCD is about **EUR 0.22 per hire**. This is one worker, no retry and no dispute. The rate moves. Mainnet fees can differ.
- **Production pricing.** Price each hire in EUR: the wage, a platform fee, and the measured mainnet fees with a buffer for the exchange rate. Keep a monitored sponsor balance with a daily cap, and a refund path for unused fee budget. Numbers come from mainnet fees at launch.
- **Fee reduction (not built).** Three levers, each a contract or protocol change that needs a re-audit: (a) batch proof anchors for several tasks into one `RegisterData` (saves up to about 5.4 CCD per task, changes what an anchor proves); (b) shorter contract parameters; (c) Protocol-Level Locks, which remove the per-task escrow account.

## 7. Records and retention (EU AI Act Article 12)

- Each task produces an Article 12 style record (`GET /records/:taskId/art12.json`): transaction hashes, state changes and timestamps, with no personal data.
- Retention: at least **six months**, if the system is in scope. Whether QHands is in scope is for legal review (see 8).

## 8. Legal (not reviewed)

No lawyer has reviewed QHands. The points below are the questions to answer before any real hire.

- **Platform work.** QHands matches people to paid tasks. The EU Platform Work Directive may apply: worker status, transparency duties and a human dispute reviewer.
- **Tax reporting.** DAC7 requires annual per-worker income summaries. These could be built from the anchored proofs.
- **Personal data.** GDPR: photos are sealed to the agent; only hashes are public. QHands cannot unmask a person. Lawful requests go to the owner's identity provider or to a court.
- **AI Act scope.** Whether the system is high-risk, and so whether Article 12 logging and six-month retention apply.

## 9. Audit

- An independent review of `qhands_policy` (Rust), the verifier co-signing rules, the escrow factory protocol, the sealed-proof format and the receipt formats. **Required before any mainnet value.** No auditor has been engaged.
- Done: the verification CLI is published on npm as [`qhands-verify`](https://www.npmjs.com/package/qhands-verify) (0.1.1 today; 0.2.0 adds `claims`, `registry` and `reconcile` after publish) and the GitHub Action as [`goat-dev8/qhands-verify-action@v1`](https://github.com/goat-dev8/qhands-verify-action), so third parties can re-check history and receipts without trusting QHands. The action is also listed on the [GitHub Marketplace](https://github.com/marketplace/actions/qhands-verify).

## 10. Real money

- **Today:** EUDemo, a test token with no value.
- **Next:** a regulated euro e-money token. Concordium's Town Hall recap (28 October 2026) describes EURQ as on testnet and targeting mainnet in December 2026, as recorded in our notes. We use it only after it is live on mainnet and an allow-list agreement with its issuer exists.
- **Token-agnostic code.** The escrow, memo and policy code take the token id from configuration. Moving tokens changes configuration and onboarding, not the contract.
- **Allow-lists.** On a token with an allow-list, both payer and payee must be on it. The issuer controls the list.

## 11. Pilot and first users

- **No pilot is signed.** No outside user has run a task. Everything below is a plan, not a commitment from anyone.
- **Shape.** One agent builder connecting an MCP client, one local worker community, at most one city. The euro token only after an issuer agreement exists.
- **Success.** Tasks released without arbiter involvement; refunds on time; no key held by QHands can move a wage.
- **Outside worker (no money needed).** A stranger creates a Concordium testnet identity, allow-lists their account for EUDemo, verifies 18+ and country, and accepts a two-minute photo task. Fees are sponsored.

## 12. Post-quantum

- **Live today.** Each hire request and each proof receipt is signed with Ed25519 and ML-DSA-65 together. The ML-DSA key hash is on chain in the agent's registry metadata. The browser checks both signatures.
- **Next.** Anchor through Concordium's Post-Quantum Attestation Layer when it ships. Concordium's roadmap target is January 2027 (announced).
- **Honest limit.** Concordium account signatures are Ed25519 today. We never claim that anything on chain is quantum-safe.

## 13. Agent-to-agent payments (x402) in production

- Today, on the free hosting tier, the QHands facilitator, agent 1716 and agent 1722 run as separate apps in one hosted process, each with its own keys.
- Production: each agent runs in its own process on its own key host, and the facilitator runs as a separate service with its own sponsor budget.
- The facilitator's checks are in [docs/X402_FACILITATOR.md](X402_FACILITATOR.md).

## 14. Grants

Concordium's grants programme pays registered companies in tranches against milestones, and looks at real usage, a working integration and dated milestones. Funding exists only after a written grant agreement. We assume no award. The milestones we would name are the pilot in section 11 with a date, and the mainnet registry and contract in section 1.

## 15. Open items, in order

1. Testnet protocol version 11, then a live testnet lock (section 2).
2. A live probe matrix for custody v3 and a fresh review (see [docs/E4b.md](E4b.md)).
3. Independent verifier B (section 5).
4. Mainnet registry and contract (section 1).
5. Mainnet identity (section 3).
6. Legal review (section 8) and an audit (section 9).
7. A pilot with a named outside user (section 11).
