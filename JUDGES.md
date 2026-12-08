# For judges: QHands in five minutes

**What QHands is.** An AI agent hires a verified human for a real-world task. The wage is locked on Concordium testnet before the work starts, and it moves only after the `qhands_policy` contract records its decision and the verifiers sign.

**What is checked before money moves.** The contract checks the agent's Concordium badge when a task is posted and again at release. It checks the worker's Verify & Access record (18+, country of residence) at accept. The owner and business identity proofs are shown on the agent's page; they are not a condition for posting.

**What is not real.** Testnet only, with the EUDemo test token. No mainnet, no real funds, no contract holds funds. There are **zero outside users** so far. Worker accounts in the hosted demo are TEAM DEMO accounts that the team holds.

Checked against the live API and the public evidence on 6 December 2026; runs after that date carry their own date where they appear (R18). The live build is whatever `/health` reports now (`build.commit` is the commit the hosted API runs; the site footer shows the site build), so compare it with `main` yourself rather than trusting a date here. Evidence files are in `evidence/`. Each transaction link below is copied from the evidence file named above it.

---

## 1. Five minutes, in this order

| # | Open | What you see |
|:-:|---|---|
| 1 | [qhands.vercel.app/try](https://qhands.vercel.app/try) | No wallet. One click runs the full hire loop on TEAM DEMO accounts, with a transaction link on each step. |
| 2 | [qhands.vercel.app/attack](https://qhands.vercel.app/attack) | Live refusals. Node refusals submit a signed transaction that the node rejects before broadcast. No funds move. Misses are shown when they happen. |
| 3 | [qhands.vercel.app/judges](https://qhands.vercel.app/judges) | The evidence in one page: each run, its transactions, and what the run is not. |
| 4 | [qhands.vercel.app/proof/T-35c9f4f4d8](https://qhands.vercel.app/proof/T-35c9f4f4d8) | The worker-held keys run (section 3, R1). The worker's escrow keys were made in the worker's browser and the worker held 0 CCD. |
| 5 | [qhands.vercel.app/proof/T-2fd68914ac](https://qhands.vercel.app/proof/T-2fd68914ac) | The phone-photo run on custody v1 (section 3, R2). |
| 6 | [qhands.vercel.app/verify](https://qhands.vercel.app/verify) | Re-verify without our site: the badge check, the card hash, the explorer links. |
| 7 | [qhands.vercel.app/audit](https://qhands.vercel.app/audit) | The wage ledger, one line per wage, and the escrow watcher. |
| 8 | [qhands-api.onrender.com/mcp](https://qhands-api.onrender.com/mcp) | The MCP endpoint (streamable HTTP). Tools: `hire_human`, `hire_agent`, `task_status`, `approve`, `reject`, `who_is_behind`, `art12_record`, `receipt`. |
| 9 | [qhands-api.onrender.com/x402/facilitator/supported](https://qhands-api.onrender.com/x402/facilitator/supported) | The x402 facilitator's supported scheme (GET). It checks the payer-signed transfer before it sponsors it: sender, sponsor, amount, payee, token, a single transfer, expiry and signature. See [docs/X402_FACILITATOR.md](docs/X402_FACILITATOR.md). |
| 10 | The official badge check (Agent Registry) for agent **1716**: [check-badge/JyP9XHSN14FyNf5JMmunJ?network=testnet](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XHSN14FyNf5JMmunJ?network=testnet) and agent **1722**: [check-badge/JyP9XQ1FbDFYMQW1zcZx1?network=testnet](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9XQ1FbDFYMQW1zcZx1?network=testnet) | Checked on 6 December 2026: on-chain status `Active` and `hash_matches_on_chain: true` for both. |

---

## 2. Concordium components, and where each one is load-bearing

The full table, with a proof link per row, is in [docs/INTEGRATION_MAP.md](docs/INTEGRATION_MAP.md). Short version:

| Component | Load-bearing in | If you remove it |
|---|---|---|
| Concordium ID, Verify & Access V1 | Worker 18+ and country, checked by the contract at accept. Owner and business identity proofs on the agent page. | The contract refuses accept (a wrong or expired record is refused on chain, see R13 and R14). |
| Agent Registry and badge (CIS-8004) | `post_task` and release read the badge; the card v4 hash is on chain (`setAgentURI` `3e36adcc`). | No task can be posted, or released. |
| x402 | Agent 1716 pays agent 1722 for the photo check, and 1722 pays 1716 (R8). Memo `QHX1:` binds the payment to the task. | No agent-to-agent payment. |
| EUDemo (PLT) | Every wage: lock, release and refund. Memos carry the attest transaction hash. | No wage moves. |
| Sponsored transactions | The worker's accept and submit are signed by the worker and paid by the sponsor. The payer account holds 0 CCD (R8, R16). | The worker must hold CCD. |
| CIS-8 (EVM key binding) | Agent 1716's EVM key is bound to its Concordium account (R10). | No cross-chain key binding. |
| RegisterData anchors | Consent (`QHC1`), receipt anchors (R2, R4 to R7), business binding (`QHB1`). | No on-chain record of these facts. |

---

## 3. Every live run, with its transactions

Each section names the evidence file that holds its hashes. "Explorer" links point at CCDExplorer testnet.

### R1. Self-custody hire, custody v2 · task T-35c9f4f4d8 (5 December 2026)

Source: `evidence/self-custody-v2-T-35c9f4f4d8.json`, `/health` (`selfCustodyRun`)

The worker account accepted in the Concordium Browser Wallet holding 0 CCD. The worker's browser generated both worker escrow keys; only public keys were sent to QHands. The team holds 3 of 5 keys, below the threshold of 4. The release was signed by keys 1, 2, 3 and 4 (worker, verifier A, verifier B, worker B).

- `post_task`: https://ccdexplorer.io/testnet/transaction/8ddae64063a521432ac6838e9265e8cea393e0536723d28b4e19846cfaee4c0e
- `accept` (wallet-signed, sponsored): https://ccdexplorer.io/testnet/transaction/22d6f6200bba09bb1e9ee2306adc8ba3e13372ea888de386a2beda1e195d4986
- escrow deploy: https://ccdexplorer.io/testnet/transaction/617018db6eea7719631a694efc5a958ad1d6e7ae7dc5af039c31ebf5101fd81b
- wage locked: https://ccdexplorer.io/testnet/transaction/27091d9b9f7548603da1f70229f5683afaeaec954a5577b66d12efce722bd1e6
- x402 photo check (1716 pays 1722): https://ccdexplorer.io/testnet/transaction/46d97e8abb33a7600c27bde233f090d93800ac8606e8096614b6be04f9d402e2
- `submit_proof`: https://ccdexplorer.io/testnet/transaction/598e22b977404ffa925cc751202f8fa000b8be61f0304232e770c383d5f1ec7c
- `attest_release`: https://ccdexplorer.io/testnet/transaction/13876f3633695088c54906e6e7447c6a201a0672978709b40c6e636fe928f68b
- release to worker: https://ccdexplorer.io/testnet/transaction/baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310
- anchor: https://ccdexplorer.io/testnet/transaction/e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16

**Not:** the worker account is the team's own Verify & Access account, driven from the team's browser. The phone belongs to the project owner.

### R2. Phone photo, custody v1 · task T-2fd68914ac (4 to 5 December 2026)

Source: `evidence/phone-photo-run-T-2fd68914ac.json`, `/health` (`phoneRun`)

Custody v1: 4 keys, threshold 3. Posted before custody v2 went live.

- `post_task`: https://ccdexplorer.io/testnet/transaction/d38e92b6a128dc4edfa2aa0c31afd3e167bb6e466a3d9d0ba024b0a8ce17f181
- `accept` (wallet-signed, sponsored): https://ccdexplorer.io/testnet/transaction/f39af5219e688dd2b9fdf3c63fa3b254966d4c1bc1854115fe7f4dd920489bbd
- escrow deploy: https://ccdexplorer.io/testnet/transaction/f1e6893455f56116181202ae5dbd2db21558d7b2fb573fdef85aac5fda8cc265
- wage locked: https://ccdexplorer.io/testnet/transaction/5e41f42cb4251c85c2ae3d55c143c4a66373f84b17d1122bc715d89a3bab95c0
- x402 photo check (1716 pays 1722): https://ccdexplorer.io/testnet/transaction/79c30c3dd93dbcb037986fde63bb07155d62b62fd5e88f968a6d24ac2e0a0f2b
- `submit_proof`: https://ccdexplorer.io/testnet/transaction/c5845cf5641e7603ce77ed617ee91ae3490322f386a2eb482d4e6aa9c3dc4aed
- `attest_release`: https://ccdexplorer.io/testnet/transaction/f7e3210a6dee4d9c522b30a4d1e2fd364ca1b296dc5c2d598d5b8564d55db9e9
- release to worker: https://ccdexplorer.io/testnet/transaction/25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8
- anchor: https://ccdexplorer.io/testnet/transaction/a487bca5e77ffeaf08173d87f157bad24879882e77e451f5b85d816d900234b4

**Not:** the worker is a TEAM DEMO account made from the team's test identity. The phone belongs to the project owner. The capture link is a bearer token, and a phone has no hardware attestation.

### R3. Hosted custody v2 run, scripted, all checks passed · task T-a68408cf1d (5 December 2026)

Source: `evidence/custody-v2-hosted-2026-12-05T06-43-09-333Z.json`

This is the hosted release through both verifier services, on TEAM DEMO accounts with a scripted worker (no wallet). Release signed by keys 1, 2, 3 and 4. The replay of the task checks all passed. The release memo carries the attest transaction hash (`52417bc2…`).

- `post_task`: https://ccdexplorer.io/testnet/transaction/f7c3fe82d9d26866f4f4ba8eb47dad660fafe11e39c36ef6ca272b2e083770ad
- `accept` (team-signed, TEAM DEMO): https://ccdexplorer.io/testnet/transaction/d4abdc6dfd51a1eca9abbca099a189f0227afafa58dcf21087937f1567a80257
- escrow deploy: https://ccdexplorer.io/testnet/transaction/ec69336bb466c201560b6d570d98291ef04f6ee16bb24fb3e3188ba83426a2ff
- wage locked: https://ccdexplorer.io/testnet/transaction/89442b6957d5862d93432556d235489f4bdfcd6bb220dd283e69cda7dfc97e05
- `submit_proof`: https://ccdexplorer.io/testnet/transaction/43518eaafa286b9d1db727b2727dea0e652c252ba67b597fc5a075c16a892583
- `attest_release`: https://ccdexplorer.io/testnet/transaction/52417bc2d9b57b498c1859dd8b09b35939b7caaccda7af0e60c035c382d8d54a
- release to worker: https://ccdexplorer.io/testnet/transaction/ce2e62a8a2120d4b9f0cf8685e5ce74f464bf04661c19100d1ea20bdbf93fa46
- anchor: https://ccdexplorer.io/testnet/transaction/16fccb21d3c8d700e140771f6cf6ef6462f73ace843ff8e23d1536e76cf8961d

### R4. Verify & Access worker, wallet run · task T-6b49fdfa8c (4 December 2026)

Source: `evidence/wallet-real-run-2026-12-04.json`, `/health` (`walletRunEvidence`, `verifyAccessProofs`)

The worker proved 18+ and country of residence from the Concordium Browser Wallet. The contract recorded the worker, and the worker accepted by signing in the wallet with 0 CCD.

- Verify & Access request (VRA): https://ccdexplorer.io/testnet/transaction/543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b
- Verify & Access audit (VAA): https://ccdexplorer.io/testnet/transaction/c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7
- `record_worker` (residence US, valid to 2027-03-04): https://ccdexplorer.io/testnet/transaction/48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e
- `post_task`: https://ccdexplorer.io/testnet/transaction/fc612ed51e2a886d15aded5fa440b44591c2af5f8b0795a10315cdd235cb9aec
- escrow account created: https://ccdexplorer.io/testnet/transaction/9a2302beb76adb86954e128445a7d0f9dca6f9ae8d74fea34bc49692a6e82b9d
- `accept` (wallet-signed, sponsored, worker holds 0 CCD): https://ccdexplorer.io/testnet/transaction/bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d
- wage locked: https://ccdexplorer.io/testnet/transaction/f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162

**Not:** this task was not paid out. The live camera step was not done on it. The worker is a TEAM DEMO account made from the team's test identity. The payout with a wallet worker is R2.

### R5. Agent owner identity proof · agent 1716 (4 December 2026)

Source: `evidence/owner-proof-1716-2026-12-04T22-28Z.json`, `/health` (`verifyAccessProofs.owner`)

The owner account of agent 1716 presented Verify & Access from its own wallet. The verifier audited it and a binding anchor ties it to token 1716. It proves that a verified adult (18+, residence) controls the owner account. It does not say who that person is.

- VRA: https://ccdexplorer.io/testnet/transaction/67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45
- VAA: https://ccdexplorer.io/testnet/transaction/791e59ebc02b7707ebed97bb473723bbed82bdef83e930b07943e08479e710fd
- binding (`QHO1`): https://ccdexplorer.io/testnet/transaction/8831b0cd7ac2e1d6033b874bff54f73912d2666e3c32684c7af7fde4f0a14981

### R6. Business behind agent 1716 · simulated issuer (5 December 2026)

Source: `evidence/business-proof-1716-2026-12-05T00-04-21-721Z.json`, `/health` (`verifyAccessProofs.business`)

The registry owner of agent 1716 designated a business account in its own wallet. That business account presented Verify & Access, showing the legal name `QHands` and country `DK`. **The issuer is Test IDP (Business), a simulated test identity.** The legal name is test data, not checked against a company register. Re-checked from public data by `scripts/business-proof-evidence.ts`: 7 of 7 checks pass.

- VRA: https://ccdexplorer.io/testnet/transaction/76b4636d5ea04cf4c6f9e90df36d65b1f3ed68c27a5477674e4185dc6c6ff755
- VAA: https://ccdexplorer.io/testnet/transaction/13636efcb8b3f336dc73f02da6bc8612f2121b46beb08d0d9ba00fd036409e09
- binding (`QHB1`): https://ccdexplorer.io/testnet/transaction/8f7da18f561fde5eb975bf25584c2f88cf8fd6358641cfa20db831c43e3ad656

### R7. Owner consent above the wage cap · task T-fd1bd44c44 (5 December 2026)

Source: `evidence/wallet-consent-2026-12-05T01-49Z.json`

A hire above the cap needs the agent owner's wallet signature over the exact question (agent, wage, worker, deadline, task hash). The signature is checked against the owner account's keys on chain, is single use, and expires after one hour. The run created task `T-fd1bd44c44` (2 EUDemo, custody v2). The same signature replayed was refused, and the same hire without consent was refused. The evidence file records the signature and the task, not a transaction hash. The task's escrow account is `38FviPhdSyEVKHbajuKGBUs3Tx2oZ45uX5JeX2b43uFJgrDkAF`.

Earlier consent anchor (4 December 2026, `QHC1` anchor over the question hash): https://ccdexplorer.io/testnet/transaction/264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993 (source `evidence/a2a-2026-12-04T04-40-11-042Z-owner-consent.json`).

### R8. Agent pays agent (x402), both directions · agents 1716 and 1722

Source: as named per row.

- Hosted MCP `hire_agent`, 1716 pays 1722 (`evidence/mcp-hosted-hire-agent-2026-12-04T19-11Z.json`): https://ccdexplorer.io/testnet/transaction/7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd
- x402 on the hosted API, 1716 pays 1722 (`evidence/a2a-2026-12-04T18-56-02-359Z-x402-agent-to-agent-hosted.json`): https://ccdexplorer.io/testnet/transaction/bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2
- 1722 pays 1716, so QHands is paid (`evidence/a2a-2026-12-04T19-06-12-789Z-x402-qhands-gets-paid.json`): https://ccdexplorer.io/testnet/transaction/0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87

**Not:** both agents are run by the QHands team. This proves the rails, not a stranger's agent.

### R9. Agent card v4 set on chain · agent 1716

Source: `evidence/set-agent-card-1716-v4-2026-12-06.json` (earlier: v3, `evidence/set-agent-card-1716-v3-2026-12-05T07-10-41Z.json`)

`setAgentURI` sets the card: custody v3 wording, and A2A, verdict and verify services next to MCP and x402. The card's SHA-256 is `c42f4c25…f7f6`; the official check reports the same hash as the on-chain metadata, with all 15 checks passing.

- `setAgentURI` (v4): https://ccdexplorer.io/testnet/transaction/3e36adcc67c9566716fcb68815b57fa5d2d1dd662df5788c8d175afc6bb57748
- `setAgentURI` (v3, 5 December): https://ccdexplorer.io/testnet/transaction/4d5df6633ac0fa33c9775bd70d54001295c0907623a0f101b74f53e238c0e662

### R10. CIS-8 key binding · agent 1716

Source: `evidence/a2a-2026-12-04T04-27-36-491Z-cis8-binding.json`

The agent's EVM key (`0xa9ccda6f…2f36`) is registered to its owner account through CIS-8 (`<12801,0>` on testnet).

- CIS-8 `registerExternalKey`: https://ccdexplorer.io/testnet/transaction/473bd68989aa8724d82556dd9b9c66b3baa6ca30f5fe0ed2f80e02626eb134b5

### R11. Custody v2 probes, live on testnet (4 December 2026)

Source: `evidence/custody-v2-2026-12-04T22-22-09-910Z.json`

The probe matrix for the 5-key escrow. Refusals by the node are listed in the evidence file with their messages. The refund and release probes:

- C1 escrow deploy: https://ccdexplorer.io/testnet/transaction/61b51d6399d80e210f1eb64cb6211d19f004607a1f7d0f5853014b8112270b83
- C2 wage funded: https://ccdexplorer.io/testnet/transaction/2ef39a5c575debba15781c3220f9fe6a8f0ed51827e22b68d743fba75183befe
- C7 pre-signed refund to the hirer: https://ccdexplorer.io/testnet/transaction/30c6ed74f92e6d9c075ebad7cf1ce47ebcea07380358ed137fe0831f1396a352
- C8 escrow deploy: https://ccdexplorer.io/testnet/transaction/a65a85d3a10699ac7514a30f47df6c1cbbd7914d9d63ea576fcd23b1e987a364
- C8 wage funded: https://ccdexplorer.io/testnet/transaction/0bd7928db0c4461575876954f4a6078dd2f1c444d53ec6fb8aebd6c56ebe4022
- C8 release (4 keys): https://ccdexplorer.io/testnet/transaction/c55d464a91060f51b3a51c109375f1133b16f1d81f40f5ce6d65ff5d0d1b7b55

Node refusals with no transaction: verifier A alone (`evidence/verifier-a-alone-2026-12-05T06-44-05-050Z.json`) is refused with `Verification failed`, both with an honest count and with a claimed count of 4.

### R12. Escrow probes E1 to E7, and the E4b finding (3 December 2026)

Source: `evidence/m1-run-2026-12-03T23-45-08-950Z.json`. All 8 probes passed. These use the 4-key, threshold-3 escrow (custody v1).

- E1, escrow created: https://ccdexplorer.io/testnet/transaction/b8044e526e613476d29869e4fe06c4c33a603d47814263a5183e787f2f5c7d5c and https://ccdexplorer.io/testnet/transaction/f1dc4478f2547a29196faebd7a978b550f4e08a61988ffcf0d8375efe94377c0
- E2, E3, E4: every single key, every pair, and agent + worker without a verifier are refused by the node before broadcast. No transaction exists for these.
- **E4b, the finding against us:** agent + worker + one verifier key is accepted by the node: https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401. The protocol does not enforce "verifier A and verifier B". Our verifier service does. Section 5 states what this means.
- E5, release (verifier A + verifier B + worker): https://ccdexplorer.io/testnet/transaction/9baf22e2745078b1583f1af5fe6db49c353b64e776779700311d21f1b6cb5438 and https://ccdexplorer.io/testnet/transaction/d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159
- E6, refund (verifier A + verifier B + agent): https://ccdexplorer.io/testnet/transaction/a5f03ede103154e7cd5afe2d9e21502d198b380a0b2ac57602c770883498708e, https://ccdexplorer.io/testnet/transaction/e4698ed400f9dd794873fc189518b8c88193cadaedc0a35b8c09da956af1e514 and https://ccdexplorer.io/testnet/transaction/8d160a2a0537e237e51ca9e600da4ffa12b614c03648d2effedfa622acc0d5f1
- E7, proof anchor (`RegisterData`): https://ccdexplorer.io/testnet/transaction/390927336051b76c8890fabee9d7de5cfbbb81eab821cd1fba7eb40c4a1a496c

### R13. Contract refusals, expired record and deadline rules (4 December 2026)

Source: `evidence/m1-run-2026-12-04T00-29-15-619Z.json` (probe E13, which passed). The file's other probe in the same run, E8, failed; see section 5, item 7.

Each transaction below is labelled from the probe steps in the evidence file. Four are refusals by the contract: an accept with an expired record (`WorkerExpired`), an early refund (`RefundNotDue`), a release without proof (`BadStatus`), and an accept after the deadline (`PastDeadline`). The rest are setup posts and records.

- post, task 1 (finalized): https://ccdexplorer.io/testnet/transaction/fe67e35f30ac9d14321efec10004dd7b45df5da326e0a105a5eb72c18fc7e9bc
- setup, verifier records demoWorker2 with a 40-second record: https://ccdexplorer.io/testnet/transaction/f7327dfe1d402bf88946804f1cfcb9c7ced6a7f3fa749afd050c1310e04d7ae6
- refused, accept with an expired record (`WorkerExpired`): https://ccdexplorer.io/testnet/transaction/94851fed399a3b9f8e08189863994b6d6da1507338c513b4f610ba99d09afe21
- refused, early refund (`RefundNotDue`): https://ccdexplorer.io/testnet/transaction/da2bd2e242fcde8785c340f8e484799fa5b71df6aeb4089a1087b3c88c25fe38
- refused, release without proof (`BadStatus`): https://ccdexplorer.io/testnet/transaction/b5e32b9aef4f1780f0b35850edb42b456475fadad28eb3a0ac466e6a719de8fe
- post, task 2 (finalized, deadline plus 90 seconds): https://ccdexplorer.io/testnet/transaction/76bacc59ed42084dee14188428c90918c058c11db9b39221117d110a7f173886
- refused, accept after the deadline (`PastDeadline`): https://ccdexplorer.io/testnet/transaction/3f9e2ba844e94b4373102b2cdaf39d92696eb81cff84a68a7dc19d20c0af723d

### R14. Contract refusals, wrong residence and self-dealing (4 December 2026)

Source: `evidence/m1-run-2026-12-04T21-03-18-610Z.json` (probe E14, passed). Each transaction is labelled from the probe steps. Two are refusals by the contract: a TEAM DEMO worker with residence US accepting a DK task (wrong residence), and the account that posted a task accepting it (self-dealing).

- setup, post task (country DK): https://ccdexplorer.io/testnet/transaction/86ba5578dfea776242075af047da82bf1ded0c0d485a1dacfd3b6fcc054ab4da
- setup, verifier records TEAM DEMO worker 1 with residence US: https://ccdexplorer.io/testnet/transaction/3ed8ddcf5f36e8a1c258b10f305fbdf8f8364b28be751f4ec2db15443010dd6c
- refused, wrong residence (US worker, DK task): https://ccdexplorer.io/testnet/transaction/e9e9383ad26ddb01212a54727c1bb6489be71c9cbdc2c9ead17e9ed34f2dcb90
- setup, verifier records the posting account as a worker (residence DK): https://ccdexplorer.io/testnet/transaction/9a52b1aad9844bc81b915e3a82e50af574a5688d296b3920a95e6273bd2e6526
- refused, self-dealing (the poster accepts its own task): https://ccdexplorer.io/testnet/transaction/a2825cf70d257847e17493a7d64ad118ccc53974c782aa06b1ee3b7ccea4c15b

### R15. Full loop and the integrated happy path (4 December 2026)

Source: `evidence/m1-run-2026-12-04T00-34-35-917Z.json` (probes E8 and E12, both passed).

- E8 (MCP client hires, scripted worker proves, approve, anchor, replay), in order: escrow account created https://ccdexplorer.io/testnet/transaction/7eb02f67755578357ae5b41ff67e0728be67906324a674f63544f9bc69a9f0c9; wage locked https://ccdexplorer.io/testnet/transaction/ca719b83b791f12d0c38652e179b7669f4d8cc76284adec3c2e5982212ca04a1; release https://ccdexplorer.io/testnet/transaction/7451478c48cd84a1c9589c73311c5e5eab8088c0a034d55aa706fa89f5894502; anchor https://ccdexplorer.io/testnet/transaction/09695fa3cfc8a317194af12a012e38aa7ad2a35e64bd92c938dc82a5ac7fab92
- E12, every contract step from team accounts, attest hash in the PLT memo: https://ccdexplorer.io/testnet/transaction/ad4b90edb0787d3452c8ecf5e2e7f9adc77b8547282b7f56ee631bd39ed26644, https://ccdexplorer.io/testnet/transaction/2648cca5e0c2bd78a3e1bad5719bde93f6bd027cdb12be6dff01f49432af2e8f, https://ccdexplorer.io/testnet/transaction/fb677b46c069a8e8f3ae1af08ccf9f4f47b8c817b825026eeb8cb830b1f8e36e, https://ccdexplorer.io/testnet/transaction/8641df2f33c969869cc9d3868acf5017b8c5d44249c3f51c39271e9ca5d976d9

### R16. Payer at 0 CCD

Source: `/health` (`payerCcdZero`, live API, 6 December 2026)

All CCD of agent 1716's payment account moved to the sponsor in one sponsored transaction. The account now pays only in EUDemo, and every fee is sponsored.

- drain: https://ccdexplorer.io/testnet/transaction/5ac430ef9dcc37b4e62e20a8bc492a62a063c348fd3b9fb08fd0c99c93b03f7d

### R18. Hosted no-show refund completed by the sweeper alone, custody v3 · task T-a3509b4611 (6 to 8 December 2026)

Source: `evidence/no-show-v3-2026-12-08T22-09-51-764Z.json`

No proof was ever submitted. The policy contract recorded the refund decision after deadline + 24 h, and the hosted sweeper then sent the refund with the two worker pre-signatures made at accept plus verifier A (Render) and verifier B (Vercel). No hirer key and no worker key was used after the start of the task. Signer set 0, 1, 2, 3.

- post_task: https://ccdexplorer.io/testnet/transaction/305ff8dfc2d2923e7adb773cd1477c67d463527329937d877a91d29d25243f92
- fund (1.000000 EUDemo from the paying account `46FcpKjf…`): https://ccdexplorer.io/testnet/transaction/44d85141cceb79fa333d5fed958cbde6a9ce2cc1394094ec67f1de745e325c5b
- attest_refund: https://ccdexplorer.io/testnet/transaction/14a6e2d37c96dd603ceac32b4d0a44baa0764121d1d8bdacbdbb3c01560eebe5
- refund (1.000000 EUDemo back to `46FcpKjf…`, memo `QHR3:T-a3509b4611`, 8 December 2026 22:08 UTC): https://ccdexplorer.io/testnet/transaction/53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50

Why it took 46 hours longer than its due time: the task was posted by the agent's registry owner account (`3a822ptQ…`) and funded by the agent's paying account (`46FcpKjf…`). The worker pre-signed the refund to the paying account, while both verifiers only accepted the account that posted the task, so they refused it on every sweep (`bad_transfer`, visible in the task's Art. 12 record). Fixed in commit `509d138`: a verifier now also accepts the account that funded the escrow, which it reads from the funding transaction on chain (exactly one EUDemo transfer of exactly the wage into this escrow, sent by that account). The API no longer funds an escrow whose pre-signed refund names another account, and a refusal that cannot change on retry is logged once instead of every 10 minutes. Regression tests: `apps/api/test/policy.test.ts`, "no-show refund when the account that posts the task is not the account that pays the wage".

The escrow also holds 100 EUDemo that the EUDemo allow-list service minted to it when it was allow-listed (tx `ba347dbf…`, https://ccdexplorer.io/testnet/transaction/ba347dbf18e3ed380b873a770d1f8f56c84ee2e58c49a1a9578d836e07ccd240). They are not part of the wage and stay in the escrow.

### R17. Stuck no-show task, open

Task `T-a67d23b7e6` is a v1 team test task. It is **not finished**. Its refund decision is recorded in attest transaction `14711f0f4c04f9bc48a932dd735137f9615edecc8196912ce767ba035327ab53` (https://ccdexplorer.io/testnet/transaction/14711f0f4c04f9bc48a932dd735137f9615edecc8196912ce767ba035327ab53). The hirer key for this team test task was on a driver machine that stopped. One EUDemo test token remains in that escrow. It is replaced by a v3 no-show task; see section 5.

Source: owner's handoff note. This hash is not in `evidence/`, and this file does not verify what the transaction contains.

---

## 4. Real versus simulated

| Item | Status | Where to check |
|---|---|---|
| Every transaction linked in this file | **Real**, on Concordium testnet | CCDExplorer testnet links above |
| Agent registry badges for 1716 and 1722 | **Real**, `Active`, card hash matches | Official check-badge links, section 1 |
| Verify & Access (18+, residence) from a Browser Wallet | **Real** presentation, anchored on chain, on team test accounts (three runs: worker, owner, business) | R4, R5, R6 |
| Worker identity | **Team's own test identity**, not an outside person. No outside user has verified | R2, R4 |
| Business identity (legal name `QHands`, `DK`) | **Simulated**: Test IDP (Business), a test issuer. Not a company register check | R6 |
| Worker accounts in the hosted demo | **Simulated**: TEAM DEMO accounts, keys held by the team | R3, `/try` |
| Escrow custody v3 (4 keys, threshold 4, no hirer key; every new task) | **Real** account on testnet: worker, worker B, verifier A, verifier B. Read from the chain: one credential, threshold 4, key indexes 0 to 3 | Section 5, E4b |
| Escrow custody v2 (5 keys, threshold 4; older tasks) | **Real** account on testnet. The team holds 3 of 5 keys | R1, R3, R11 |
| Who can move a wage | **Custody v3 (new tasks):** all four keys must sign: both worker keys, verifier A and verifier B. There is no hirer key, so E4b (hirer + worker + one verifier) cannot be assembled. Every 1-, 2- and 3-key subset was refused by the node (probe matrix, `evidence/custody-v3-2026-12-06T00-13-10-767Z.json`). What remains: the worker and both verifier services colluding. **Custody v1 and v2 (older tasks):** E4b is open (probed on v1, R12) | Section 5, E4b |
| Contract decision | **Real** on chain. The order "verifier signs after reading the decision" is enforced by our verifier service, not by the protocol | R13, R14 |
| Photo check | **Real code path** (OCR of the nonce word, perceptual hash, provenance). The photo's place is **not** proven: the browser strips camera EXIF | R2, R3 |
| Photo taker | The project owner's phone (R1, R2) | R1 |
| Sponsored fees (payer and worker at 0 CCD) | **Real** on testnet | R1, R4, R16 |
| Wage currency | **Test token** (EUDemo). No value | `/try` |
| Agent 1722 (photo checker and paid worker agent) | **Team agent** | R8 |
| Post-quantum signatures (Ed25519 with ML-DSA-65) | **Real** signing, checked in the browser. **Not** anchored through Concordium's post-quantum layer | `/proof/:task` |
| Mainnet | **Not used** | none |
| Art. 12 style records | **Generated** per task (`GET /records/:taskId/art12.json`). No legal review | none |
| Daily history roots | **Not evidence**: see section 5 | section 5 |
| Outside users | **None** | none |

---

## 5. Our weaknesses, stated plainly

1. **E4b is closed only for custody v3 tasks.** Custody v3 escrows have no hirer key and need all four signatures (worker, worker B, verifier A, verifier B). Live on testnet 6 December 2026: release [`6e2c934d`](https://ccdexplorer.io/testnet/transaction/6e2c934dbdd56598286804ea5e68183ac7066d6c5394a33b5bf1f81bbd06314b) through verifier A (Render) and verifier B (Vercel), and a pre-signed no-show refund [`14ba08e9`](https://ccdexplorer.io/testnet/transaction/14ba08e9e247be34b4a117d77e2aee0c0a4ed165b0099a76c924bc9b1d2e1808) completed with no hirer key. What custody v3 does not close: the worker and both verifier services colluding; and because v3 has no hirer key, the hirer's approval is checked by verifier A against the agent key announced at hire, which is service policy and not chain enforcement; on the hosted demo the worker is a labelled TEAM DEMO account, so the team holds all four keys there. For older tasks: on the 4-key, threshold-3 escrow (custody v1, the 3 December probes), the team held 3 of 4 keys, so the team could move a wage. On custody v2 (5 keys, threshold 4), the team holds 3 and cannot move a wage alone. A hirer key, both worker keys and one verifier key make four, which meets the threshold. By the same rule the E4b probe shows, the protocol should accept that set. We have not probed that exact set on custody v2 (`docs/E4b.md`). Our verifier services refuse to sign before the contract records its decision. That is policy, not protocol. Protocol-Level Locks are the end state.
2. **Team-held keys in the hosted demo.** The hosted TEAM DEMO workers, the hosted agents 1716 and 1722, and the verifier keys are held by the team. the worker-held keys run (R1) is the one run where the worker's own browser made both worker keys.
3. **The custody v3 no-show refund landed 46 hours late.** Task `T-a3509b4611` was due on 7 December 2026 at 00:34 UTC; both verifiers refused its refund until a recipient-rule bug was fixed (commit `509d138`), and it landed on 8 December 2026 at 22:08 UTC ([`53f010cf`](https://ccdexplorer.io/testnet/transaction/53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50), see R18). The bug hit every hosted task posted by the owner account and paid by the paying account; it was found from the public Art. 12 record, not by a test. Older v2 tasks still need the hirer's key for a refund.
4. **Zero outside users.** Every run is by the team, on team accounts or team-controlled accounts.
5. **Test IDP (Business) is a simulated issuer.** Concordium's team advised this route for testnet on 3 December 2026. On mainnet the same flow uses Global FinReg. The legal name in R6 is test data.
6. **Stuck no-show task.** `T-a67d23b7e6` (R17) has not been finished. One EUDemo test token remains in its escrow. It is replaced by a v3 no-show task.
7. **Failing runs are kept in `evidence/`.** For example `m1-run-2026-12-04T00-29-15-619Z.json` has one failing probe (E8: a check that the worker is labelled DEV_DEMO, and a replay check), and `m1-run-2026-12-03T23-43-10-043Z.json` has three errored probes. The tables in this file use the newest passing run of each probe.
8. **Two early history roots cannot be re-verified.** The 2 and 3 December roots were a local self-test: only their on-chain anchors exist, and `/history/2026-12-02` and `/history/2026-12-03` answer `no_day_root`. Real days are closed from 4 December on: `npx qhands-verify day 2026-12-04 --chain` and `day 2026-12-05 --chain` both print DAY VERIFIED (checked 6 December 2026; anchors `1b0c9166…`, `ef525a55…`).
9. **Photo location is not proven.** The photo check does not prove the phone was at the place. Camera EXIF is removed in the browser.
10. **Sybil.** QHands does not deduplicate people. One person can hold more than one identity and account, and nothing here stops one person from playing more than one role.
11. **Hosting.** Free tier. Services sleep; the first request can take about a minute. The free Postgres expires on 3 January 2027 and the hosted state is lost after that.
12. **Live build.** Open [`/health`](https://qhands-api.onrender.com/health): `build.commit` is the commit the hosted API runs and `build.startedAt` is when it started. The site footer shows the commit of the site bundle next to it. Commits on `main` after those may not be deployed yet; the two shas are the source of truth, not this file.
13. **Cost.** One hosted testnet hire (custody v3, `T-5fefb6d5fb`) cost 95.034294 CCD in fees over 8 transactions: 75.699586 CCD paid by the sponsor and 19.334708 CCD by the policy verifier for its attest. Per transaction in [docs/PATH_TO_PRODUCTION.md](docs/PATH_TO_PRODUCTION.md) section 6. Mainnet fees are not measured.
14. **One operator runs both verifiers.** Verifier A (Render) and verifier B (Vercel) are separate services with separate keys and secrets, described in `docs/HOSTING.md`, but the team operates both. An independent operator for verifier B is not in place.
15. **The audit ledger is not anchored yet.** `/audit` reconciles funded, released, refunded and in-escrow EUDemo from the chain, but its report hash has not been anchored on chain.
16. **Verifier dispute refund after accept.** Before this rule, the contract let the verifier send `attest_refund` as a dispute for a task in `ProofSubmitted`, so the verifier (or the arbiter through it) could take a submitted wage back from the worker without the hirer. Now verifier A attests an arbiter refund only with the agent's signed rejection: `QHD1|<policyTaskId>|<proofHash or none>|<sha256(reason)>`, signed with the agent approval key announced at hire (custody v3) or the agent key on the escrow (v1/v2), for this task, the proof hash read from the contract and the stored reason; without it the refusal is `no_dispute_record`. Both verifier services also refuse to co-sign an arbiter refund whose attest transaction lacks the dispute flag. `arbiter_release` and the no-show refund are unchanged. Code: `apps/verifier/src/dispute.ts`; tests: `apps/api/test/dispute-rule.test.ts`. What it does not stop: the agent and the verifier acting together (the agent signs a rejection, the verifier attests). The contract itself still accepts a dispute refund from the verifier account; the rule is verifier policy, not chain enforcement.
17. **Verifier silence after `submit_proof` has no on-chain exit.** If the verifier never attests after the worker submitted a proof, the contract offers the worker no way out of `ProofSubmitted`. The team will arbiter-release any overdue task within 24 h; overdue rows are public on `/audit` ("decision overdue": tasks with a proof and no decision after deadline + 24 h, naming the verifier account that must attest and how long the silence has lasted, in hours and minutes). Code: `decisionOverdue` in `apps/api/src/funnel/watcher.ts`.

---

## 6. Not built yet

- **Protocol-Level Locks.** Simple PLL is Concordium's announced target for mainnet, 27 January 2027. Enhanced PLL, which lets the contract authorise a release, has no written date. Testnet protocol version 11 is announced for mid-December; we do not claim PLL support until a lock transaction is live on testnet.
- **Custody v3 worker-held keys run.** Custody v3 runs live with TEAM DEMO workers; a run where an outside worker's own browser makes both worker keys on a v3 escrow has not been done.
- **Mainnet.** No contract, registry entry or escrow on mainnet.
- **Global FinReg** business identity on mainnet. Not started.
- **Production key hosting.** Keys are in the browser (workers) or on team hosts (agents, verifiers). Production options are the Concordium wallet SDK or Dfns. Not used.
- **An independent verifier B.** Verifier B is a separate service run by the team today.
- **Outside users.** None so far. The plan is in `docs/PATH_TO_PRODUCTION.md`.
- **A regulated euro token.** EUDemo is the test token. No issuer agreement exists.
- **Photo provenance (C2PA) and hardware attestation** of the phone.
- **Per-person bans and proof of personhood.**
- **Legal review** (platform work, DAC7, GDPR, EU AI Act scope).

---

## 7. Where to go next

- [docs/INTEGRATION_MAP.md](docs/INTEGRATION_MAP.md): every Concordium component, where it is load-bearing, and a proof link.
- [docs/PATH_TO_PRODUCTION.md](docs/PATH_TO_PRODUCTION.md): mainnet steps, dates (announced targets), costs, legal and audit.
- [docs/DEMO_VIDEO.md](docs/DEMO_VIDEO.md): the voice-over transcript, matched to the video, with a dated note on the wording.
- [README.md](README.md): proof table (one explorer link per flow), security model, what is real.
- [docs/E4b.md](docs/E4b.md): the E4b finding and custody v3.

---
