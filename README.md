# QHands

*Accountable hands for AI agents.*

The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.

QHands lets an AI agent hire a nearby human through MCP. Wages are escrowed on Concordium in a 5-key account (threshold 4; the team holds 3, see custody v2 below), the worker sends a sealed photo, the `qhands_policy` contract attests the state change, and the release memo carries the attest tx hash. Everything targets **Concordium TESTNET** with the **EUDemo** test token. No mainnet, no real funds.

What has run on chain today: the 4-key escrow probes E1-E7; the `qhands_policy` deployments; the registered agents (tokens 1716 and 1722, valid badges); the integrated loop end to end on `qhands_policy` (E8 and E12: post_task, accept, submit_proof, attest_release by the verifier, release with the attest tx hash in the PLT memo, Q-Seals, anchor, `/replay`); E13, where the contract itself rejects an expired-record accept, an early refund, a release without proof and an accept after the deadline; real `/demo/run` loops on TEAM DEMO accounts; two Q3 history-root anchors; and the live attack sweep. **Verify & Access V1, run once for real:** on production a worker used the Concordium Browser Wallet, the verifier checked the presentation and the contract recorded the worker (see "Real Browser Wallet run" below). That worker is a TEAM DEMO account made from the team's own test identity, and the live-camera proof step was not done on that task. No outside user has verified yet. **No-show auto-refund:** a real run on the hosted server is in progress; the refund opens after deadline + 24 h and its evidence is pending until it finishes.

Owner: the QHands team. All testnet roles are derived from one team seed (the file is read programmatically, never printed or committed).

## Hosted (testnet, free tier, may cold-start)

| What | URL |
|---|---|
| Web app | https://qhands.vercel.app |
| API + MCP (streamable HTTP at `/mcp`) | https://qhands-api.onrender.com |
| Verifier (separate service, own keys) | https://qhands-verifier.onrender.com |
| Escrow factory (one endpoint, HMAC only) | https://qhands-factory.onrender.com |

Everything is on the Concordium TESTNET and on free plans: Render services sleep when idle (the first request after a pause can take about a minute), the web app is a static Vercel deployment that proxies `/api` to the API service, and `/demo/run` is limited to 30 runs a day. State (task book, proof and history keys, rate limits, the credential index) lives in a free Render Postgres, encrypted per file for the API and verifier. **That free database expires on 2027-01-03 (Render shows `expiresAt 2027-01-03T01:13Z`); after that date the hosted demo loses its state and must be recreated.** Re-run every claim with `pnpm check:live`.

Security model of the hosted layout: the seed is never uploaded. The API holds role keys only (owner, sponsor, agent, anchor, DEMO worker); the verifier holds its own three keys in a separate service; the escrow factory is the only place with identity secrets (credential-deployment inputs derived from the seed). **Identity secrets sit on one isolated testnet service; a leak allows creating testnet accounts on that identity, not moving funds.** The factory has one endpoint (`POST /escrow`), accepts only requests HMAC-signed by the API (60 s timestamp window, every nonce accepted once and remembered in Postgres), allows 40 escrows a day and credential indexes up to 180 of 200, never signs or sends a transaction, and the API re-checks that every payload it returns holds exactly the four keys it asked for. Full table and steps: `docs/HOSTING.md`.

## Accounts and contract (testnet, addresses only)

| Role | Account | Credential |
|---|---|---|
| owner (controls the agent token) | `3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A` | 0 |
| sponsor (pays fees) | `4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE` | 1 |
| policy admin | `4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv` | 2 |
| policy verifier (attestor, record_worker) | `3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP` | 3 |
| agent funding account | `46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ` | 4 |
| anchor | `3fy4XnqcpVKWmWDjE2bgyDEuhXRWnDmbAvStpkUXXdtfBcoY72` | 5 |
| TEAM DEMO worker 1 | `4A9hNbbDqDavoZ4KaAtSnDhDxJvDHPjhQRGiWThK1V4gc3dFzn` | 6 |
| TEAM DEMO worker 2 | `39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3` | 7 |

- Contract `qhands_policy`: **new tasks run on `<13232,0>`** (one policy instance per task, accept-as-agent support); **tasks created before that stay on `<13225,0>`** (kept as is). Registry `<12802,0>` (CIS-8004). Module deploy of the first contract [885d9d58...](https://ccdexplorer.io/testnet/transaction/885d9d58714fb217e064ae8e9adca7f4eed5eec323e2141173238e16bb3ebf84) (574.19 CCD), init [a7384cfa...](https://ccdexplorer.io/testnet/transaction/a7384cfae4ce352468c7571652c2c1810dcdc92d291594606432c543b74a9b33) (9.48 CCD); the `<13232,0>` deploy is [400a0bff...](https://ccdexplorer.io/testnet/transaction/400a0bff5491930daf3605c8a4e9063dbc436c0c674390c0a5139d2f93bf7fcc), init [2b11408b...](https://ccdexplorer.io/testnet/transaction/2b11408b0a38820c8026ed3419d8a4db4c641bf53e60d91b673dd5ab5e805d3e). Public facts live in `config/deployment.json`.
- Policy rules enforced by the contract: worker record exists (-13), not expired (-14), residence matches (-15), no self-dealing (-16), not past the deadline (-17), right status (-18), refund only after deadline + 24h or a dispute (-21). `post_task` queries the real registry.

## Real Browser Wallet run (Verify & Access V1, testnet)

On production, task `T-6b49fdfa8c`, a worker proved 18+ and country of residence from the Concordium Browser Wallet and accepted the task by signing in the wallet. Every hash is a testnet transaction.

| Step | Transaction |
|---|---|
| V1 request anchor | [543bc1c7...](https://ccdexplorer.io/testnet/transaction/543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b) |
| Audit anchor | [c866dd33...](https://ccdexplorer.io/testnet/transaction/c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7) |
| `record_worker` (residence US, valid to 2027-03-04) | [48fa93d5...](https://ccdexplorer.io/testnet/transaction/48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e) |
| Wallet-signed sponsored `accept` (worker account holds 0 CCD) | [bbedea41...](https://ccdexplorer.io/testnet/transaction/bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d) |
| Escrow funded | [f637c33c...](https://ccdexplorer.io/testnet/transaction/f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162) |

Worker `39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3`. **Honest limits:** this is a TEAM DEMO account made from the team's own test identity, not an outside user, and the live-camera proof step was not done on this task, so no wage was paid out. On testnet the agent key and both verifier keys are held by the team; the contract decides on chain and the verifier co-signs only after that decision, but nothing here is protocol-enforced until Protocol-Level Locks.

## Roadmap (not part of hire, accept or release)

- **Post-quantum second witness.** Built in `packages/receipt` (hybrid hire signatures, Q-Seals, an RFC 6962 style daily history root signed with SLH-DSA-SHA2-128s, anchored as plain data with RegisterData `QH1R`). Live today: every hire request and every proof receipt is signed with Ed25519 and ML-DSA-65 together (checked in your browser; the ML-DSA key hash is on chain in the agent's registry metadata). Roadmap: anchoring through Concordium's PQC Attestation Layer when it ships (January 2027 on Concordium's roadmap). The chain itself does not check post-quantum signatures: account signatures on Concordium are Ed25519 today, so we never claim anything is quantum-safe on chain.
- **Protocol-Level Locks.** See [docs/PATH_TO_PRODUCTION.md](docs/PATH_TO_PRODUCTION.md).
- Two daily history roots were anchored on testnet as a self-test (2026-12-02 [e479840b...](https://ccdexplorer.io/testnet/transaction/e479840b8a2b53b9159cffd8024931976516349b46910f9d4886b31d2d77553b), 2026-12-03 [e9666653...](https://ccdexplorer.io/testnet/transaction/e9666653c1e213d2c4ce58bf8f5d1ae6ad8cc505a30bff69e660d46cc237ce5b)); `verify-day --chain` verified both.

## What is proven

<!-- PROVEN:START -->
Newest passing run of each probe, testnet, team test accounts. Generated by `pnpm readme:proven`. Runs used: 4 evidence runs, 2026-12-03, 2026-12-04, 2026-12-04, 2026-12-04.

| Probe | Result | What | Checks | Transactions | Run (UTC) |
|---|---|---|---|---|---|
| E1 | PASS | Create 4-key, threshold-3 escrow account | 8/8 | [b8044e526e…](https://ccdexplorer.io/testnet/transaction/b8044e526e613476d29869e4fe06c4c33a603d47814263a5183e787f2f5c7d5c)<br>[f1dc4478f2…](https://ccdexplorer.io/testnet/transaction/f1dc4478f2547a29196faebd7a978b550f4e08a61988ffcf0d8375efe94377c0) | 2026-12-03T23-45-08 |
| E2 | PASS | Every single-key transfer is rejected (4 keys) | 8/8 | none (refusals happen before any transaction) | 2026-12-03T23-45-08 |
| E3 | PASS | Every 2-key pair is rejected (all 6 pairs) | 13/13 | none (refusals happen before any transaction) | 2026-12-03T23-45-08 |
| E4 | PASS | Agent + worker without the verifier is rejected (possible in an earlier 2-of-3 design, closed by the 4-key design) | 2/2 | none (refusals happen before any transaction) | 2026-12-03T23-45-08 |
| E4b | PASS | DESIGN FINDING: agent + worker + ONE verifier key is valid at protocol level | 1/1 | [7af72bfe65…](https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401) | 2026-12-03T23-45-08 |
| E5 | PASS | Release: verifierA + verifierB + worker pays the worker, who holds 0 CCD, fee sponsored | 6/6 | [9baf22e274…](https://ccdexplorer.io/testnet/transaction/9baf22e2745078b1583f1af5fe6db49c353b64e776779700311d21f1b6cb5438)<br>[d306db27f0…](https://ccdexplorer.io/testnet/transaction/d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159) | 2026-12-03T23-45-08 |
| E6 | PASS | Refund: verifierA + verifierB + agent returns the wage on a second escrow | 4/4 | [a5f03ede10…](https://ccdexplorer.io/testnet/transaction/a5f03ede103154e7cd5afe2d9e21502d198b380a0b2ac57602c770883498708e)<br>[e4698ed400…](https://ccdexplorer.io/testnet/transaction/e4698ed400f9dd794873fc189518b8c88193cadaedc0a35b8c09da956af1e514)<br>[8d160a2a05…](https://ccdexplorer.io/testnet/transaction/8d160a2a0537e237e51ca9e600da4ffa12b614c03648d2effedfa622acc0d5f1) | 2026-12-03T23-45-08 |
| E7 | PASS | Proof anchor: sponsored RegisterData, readback matches | 7/7 | [3909273360…](https://ccdexplorer.io/testnet/transaction/390927336051b76c8890fabee9d7de5cfbbb81eab821cd1fba7eb40c4a1a496c) | 2026-12-03T23-45-08 |
| E8 | PASS | Full loop: MCP client hires, scripted worker accepts and submits a proof photo, agent approves, wage lands, proof anchored, replay is all checks | 27/27 | [7eb02f6775…](https://ccdexplorer.io/testnet/transaction/7eb02f67755578357ae5b41ff67e0728be67906324a674f63544f9bc69a9f0c9)<br>[ca719b83b7…](https://ccdexplorer.io/testnet/transaction/ca719b83b791f12d0c38652e179b7669f4d8cc76284adec3c2e5982212ca04a1)<br>[7451478c48…](https://ccdexplorer.io/testnet/transaction/7451478c48cd84a1c9589c73311c5e5eab8088c0a034d55aa706fa89f5894502)<br>[09695fa3cf…](https://ccdexplorer.io/testnet/transaction/09695fa3cfc8a317194af12a012e38aa7ad2a35e64bd92c938dc82a5ac7fab92) | 2026-12-04T00-34-35 |
| E12 | PASS | Integrated happy path on qhands_policy: every contract step sent from team test accounts, attest tx hash carried in the PLT memo, replay joins all steps | 27/27 | [ad4b90edb0…](https://ccdexplorer.io/testnet/transaction/ad4b90edb0787d3452c8ecf5e2e7f9adc77b8547282b7f56ee631bd39ed26644)<br>[2648cca5e0…](https://ccdexplorer.io/testnet/transaction/2648cca5e0c2bd78a3e1bad5719bde93f6bd027cdb12be6dff01f49432af2e8f)<br>[fb677b46c0…](https://ccdexplorer.io/testnet/transaction/fb677b46c069a8e8f3ae1af08ccf9f4f47b8c817b825026eeb8cb830b1f8e36e)<br>[8641df2f33…](https://ccdexplorer.io/testnet/transaction/8641df2f33c969869cc9d3868acf5017b8c5d44249c3f51c39271e9ca5d976d9) | 2026-12-04T00-34-35 |
| E13 | PASS | On-chain refusals by the contract: expired-record accept, early refund, accept after deadline, release without proof | 6/6 | [fe67e35f30…](https://ccdexplorer.io/testnet/transaction/fe67e35f30ac9d14321efec10004dd7b45df5da326e0a105a5eb72c18fc7e9bc)<br>[f7327dfe1d…](https://ccdexplorer.io/testnet/transaction/f7327dfe1d402bf88946804f1cfcb9c7ced6a7f3fa749afd050c1310e04d7ae6)<br>[94851fed39…](https://ccdexplorer.io/testnet/transaction/94851fed399a3b9f8e08189863994b6d6da1507338c513b4f610ba99d09afe21)<br>[da2bd2e242…](https://ccdexplorer.io/testnet/transaction/da2bd2e242fcde8785c340f8e484799fa5b71df6aeb4089a1087b3c88c25fe38)<br>[b5e32b9aef…](https://ccdexplorer.io/testnet/transaction/b5e32b9aef4f1780f0b35850edb42b456475fadad28eb3a0ac466e6a719de8fe)<br>[76bacc59ed…](https://ccdexplorer.io/testnet/transaction/76bacc59ed42084dee14188428c90918c058c11db9b39221117d110a7f173886)<br>[3f9e2ba844…](https://ccdexplorer.io/testnet/transaction/3f9e2ba844e94b4373102b2cdaf39d92696eb81cff84a68a7dc19d20c0af723d) | 2026-12-04T00-29-15 |
| E14 | PASS | On-chain refusals by the contract: wrong residence, self-dealing | 3/3 | [86ba5578df…](https://ccdexplorer.io/testnet/transaction/86ba5578dfea776242075af047da82bf1ded0c0d485a1dacfd3b6fcc054ab4da)<br>[3ed8ddcf5f…](https://ccdexplorer.io/testnet/transaction/3ed8ddcf5f36e8a1c258b10f305fbdf8f8364b28be751f4ec2db15443010dd6c)<br>[e9e9383ad2…](https://ccdexplorer.io/testnet/transaction/e9e9383ad26ddb01212a54727c1bb6489be71c9cbdc2c9ead17e9ed34f2dcb90)<br>[9a52b1aad9…](https://ccdexplorer.io/testnet/transaction/9a52b1aad9844bc81b915e3a82e50af574a5688d296b3920a95e6273bd2e6526)<br>[a2825cf70d…](https://ccdexplorer.io/testnet/transaction/a2825cf70d257847e17493a7d64ad118ccc53974c782aa06b1ee3b7ccea4c15b) | 2026-12-04T21-03-18 |

Transactions listed: 29 (29 distinct).

<!-- PROVEN:END -->

## Not proven live

| Item | Status |
|---|---|
| Verify & Access V1 worker path | Ran live once through a real Browser Wallet on a TEAM DEMO worker account (see "Real Browser Wallet run"). Not run: the live-camera proof and payout for a wallet worker, and any outside user. Demo workers without a wallet carry a labelled DEV_DEMO record. |
| Auto-refund after deadline + 24h | Rule enforced by the contract and covered by tests. A real run on the hosted server is in progress; its evidence is pending until the refund opens. E13 proves the early refund is rejected. |
| Hosting | Free-tier testnet deployment, see "Hosted" above. No uptime promise: services sleep, and the free Postgres expires on 2027-01-03. Paid hosting, an HSM and multiple instances are in `docs/PATH_TO_PRODUCTION.md`. |

Early prototype runs on a separate developer account are not part of this submission.

### Agent owner identity proof (real Browser Wallet run, testnet)

The owner account of agent 1716 (`3a822ptQ…Hx1A`) showed a Verify & Access V1 presentation from its wallet. The verifier audited it without writing a worker record and anchored it, and a binding anchor ties the audit to token 1716. Request [`67754d55…bd45`](https://ccdexplorer.io/testnet/transaction/67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45), audit [`791e59eb…10fd`](https://ccdexplorer.io/testnet/transaction/791e59ebc02b7707ebed97bb473723bbed82bdef83e930b07943e08479e710fd), binding [`8831b0cd…4981`](https://ccdexplorer.io/testnet/transaction/8831b0cd7ac2e1d6033b874bff54f73912d2666e3c32684c7af7fde4f0a14981). Read it at `/api/agents/1716/owner-proof`; evidence file `evidence/owner-proof-1716-2026-12-04T22-28Z.json`.

### Agent-to-agent evidence (real testnet transactions, TEAM agents on both sides)

| What | Transaction | Record |
| --- | --- | --- |
| Hosted MCP `hire_agent`: 1716 pays 1722 | [`7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd`](https://ccdexplorer.io/testnet/transaction/7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd) | `evidence/mcp-hosted-hire-agent-2026-12-04T19-11Z.json` |
| 1722 pays 1716 (1716 is paid) | [`0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87`](https://ccdexplorer.io/testnet/transaction/0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87) | `evidence/a2a-2026-12-04T19-06-12-789Z-x402-qhands-gets-paid.json` |
| x402 on the hosted API: 1716 pays 1722 | [`bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2`](https://ccdexplorer.io/testnet/transaction/bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2) | `evidence/a2a-2026-12-04T18-56-02-359Z-x402-agent-to-agent-hosted.json` |
| Owner-consent anchor | [`264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993`](https://ccdexplorer.io/testnet/transaction/264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993) | `evidence/a2a-2026-12-04T04-40-11-042Z-owner-consent.json` |

## Security model (exact wording)

New tasks use **custody v2**: the escrow account has five keys `{agent, worker, verifierA, verifierB, workerB}` and credential threshold 4. The team holds 3 of them (agent, verifier A, verifier B), below the threshold. **The team alone cannot move a locked wage anywhere except back to the hirer before payout**: the no-show refund is one fixed transfer the worker pre-signs at accept (escrow nonce 1, the whole wage, back to the hirer, memo `QHR2:<taskId>`). Release = worker + workerB + verifierA + verifierB. Research, sources and live proof (C1-C9): `docs/CUSTODY_RESEARCH.md`. Tasks created before custody v2 used the 4-key threshold-3 escrow described below, where the team held the threshold.

The earlier (v1) escrow account has four keys `{agent, worker, verifierA, verifierB}` and credential threshold 3, so the chain accepts a spend only if at least 3 of the 4 distinct keys signed it.

- Every valid 3-key subset contains **at least one verifier key** AND **at least one party key** (agent or worker). That is verified by a unit test that enumerates all 15 non-empty subsets (`packages/chain/test/escrow-security.test.ts`) and on testnet by E2 (4 single keys rejected), E3 (6 pairs rejected) and E4 (agent + worker rejected).
- The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks. Custody v2 (new tasks): a spend needs 4 distinct keys of the 5 and the team holds 3, so the team alone cannot move a locked wage anywhere except back to the hirer before payout. v1 tasks: the team held 3 of the 4 keys at threshold 3, so the operator could move a wage. In both, "the contract decides first" is enforced by our verifier service until Protocol-Level Locks. The recorded transaction E4b shows that agent + worker + one verifier key can also move a wage at protocol level.
- "Both verifier keys" is **service policy only**. The chain also accepts agent + worker + one verifier key (E4b is a transaction that proves it). The verifier process enforces that both of its keys co-sign, and the API will not build a transfer without it.

Residual risk, stated plainly: a verifier plus one party (agent or worker) could collude and move the wage, because that is a valid 3-key subset. The mitigation is the `qhands_policy` contract attest step: the verifier reads `view_task` itself, sends `attest_release` / `attest_refund`, waits for finalized success and only then co-signs. The attest tx hash travels in the PLT memo (`HND1A:<hash>`) and both client sides verify it before signing. `requirePolicyAttest` is ON by default.

### Where the keys live

- `apps/verifier` is a separate process on its own port. It holds verifier keys A and B per task in `data/verifier-keys.private.json`, encrypted at rest with AES-256-GCM (see "Verifier key-encryption key" under Not done yet: environment variable on the hosted service, derived from the team seed only for local runs). The API task book (SQLite) holds no verifier private key; this is checked in E8 by searching both files for the decrypted key bytes.
- The API talks to the verifier over HTTP; every request carries an HMAC over method, path, timestamp and body (`VERIFIER_HMAC_SECRET`, 60 s window, single use).
- The verifier does not take the API's word for anything it can read itself. Before co-signing a release or refund it reads the escrow from the chain (4 keys, threshold 3, its own keys at indexes 2 and 3, EUDemo balance at least the wage), recomputes the transfer digest, checks that the transfer is exactly "whole wage, escrow to the declared recipient", verifies the worker (release) or agent (refund) signature against the key the **chain** holds for that index, checks that the stated reason fits the facts (a release needs a proof; auto-release needs deadline plus grace; a no-show refund needs a passed deadline and no proof), and never signs both directions for one escrow. What it still takes from the API: the task facts (reason, proof hashes, deadline). That residual trust is what the policy attest step is for.
- Run it: `VERIFIER_KEK=<64 hex> VERIFIER_HMAC_SECRET=<secret> pnpm tsx apps/verifier/src/server.ts`, then start the API with the same `VERIFIER_HMAC_SECRET` and `VERIFIER_URL`.

### Agent control proof

`POST /tasks` needs more than a valid registry badge. By default (`requireAgentAccountMatchesRegistry` = true) the agent calls `GET /agent-challenge`, signs the returned single-use message with the key of the token's registry owner account or its `agentWallet` (Concordium `signMessage`), and sends it as `control`. The API verifies it with web-sdk `verifyMessageSignature` against the keys read from the chain. A wrong key, a valid signature by another account, a replayed challenge, an edited challenge and an expired challenge are all refused (unit tests). Challenges are tracked in memory, so a restart forgets used ones; they still expire after 10 minutes.

## Layout

- `packages/chain`: client with retry and secret redaction, team role derivation (`roles.ts`), escrow, EUDemo, anchor, `qhands_policy` helpers (`policy.ts`), read-only CIS-8004 registry reader, credential-index allocator, sponsor budget, verifier wire protocol.
- `packages/receipt`: canonical JSON, Ed25519 + ML-DSA-65 hybrid, Q-Seals (`qseal.ts`), Merkle + SLH-DSA day roots (`history.ts`), ML-KEM-768 + X25519 sealed proofs.
- `apps/api`: Hono + SQLite task book, policy-mode lifecycle, `/replay`, `/proof`, `/history`.
- `apps/verifier`: key store, HMAC server, on-chain re-checks, `attest`, `recordWorker`, V1 path.
- `apps/mcp`: MCP server (stdio and HTTP). `apps/web`: React front end (`/`, `/try`, `/attack`, `/w`, `/roadmap`, `/judges`).
- `contracts/qhands_policy`: Rust contract. `scripts/`: `setup-accounts`, `deploy-policy`, `register-agent` (dry-run only), `test-chain`, `qhands` CLI, `q3-live`.

Reproduce: `pnpm install`, `pnpm test`, `pnpm test:chain E1-E7` (about 50 CCD of sponsor fees; needs the team seed file), `pnpm readme:proven`.

Screenshots in `apps/web/screenshots/`, taken from the hosted site (testnet, free tier): `hosted-home.png`, `hosted-try-done.png` (a real hosted loop with its transaction links), `hosted-attack.png` (live attack sweep), `hosted-roadmap.png`. Older local captures: `attack-live.png`, `try-live.png`, `try-live-done.png`. Mock-mode captures, if any, carry `MOCK` in the file name and use synthetic data.

## Not done yet

- Worker verification for the no-wallet demo is a labelled TEAM DEMO record. The V1 path ran once with a real wallet on a team account; no outside worker has verified.
- Verifier key-encryption key, stated once: on the hosted deployment it is the secret environment variable `VERIFIER_KEK` of the `qhands-verifier` service (a Render secret, never in the repo), and the AES-256-GCM encrypted per-task key file is stored in Postgres; anyone holding both the variable and the file, which means the operator, can decrypt it. There is no HSM. When run locally and `VERIFIER_KEK` is not set, the code derives the key from the team seed.
- Used agent-control challenges are kept in memory only.
- Each escrow also holds 100 EUDemo credited by the testnet faucet when it is allow-listed (testnet artifact).
- No photo provenance (C2PA), no per-person bans, no mainnet.

## License

MIT, see [LICENSE](LICENSE). The repository is public. It contains no keys or seeds; the team seed and every private key file stay outside it, and a full-history secret scan was run before it was made public. Everything here runs on Concordium testnet with a test token only.
