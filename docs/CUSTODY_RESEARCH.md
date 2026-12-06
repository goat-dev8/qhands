# Custody research: who can move a locked wage

Testnet only. No contract ever holds funds. Every claim below is either cited or proven by a testnet transaction in `evidence/custody-v2-2026-12-04T22-22-09-910Z.json`.

**The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. For custody v3 tasks (every new task) there is no hirer key on the escrow, so a hirer, worker and one verifier colluding (E4b) cannot be assembled; what remains is the worker and both verifier services colluding, and Protocol-Level Locks are the end state. For custody v1 and v2 tasks E4b is still open (disclosed).**

Result: new tasks use **custody v3** (4 keys, threshold 4, no hirer key; section below). Tasks created before it used custody v2, where the team alone cannot move a locked wage anywhere except back to the hirer before payout.

## Custody v3 (every new task, 6 Dec 2026)

- Keys: index 0 worker, 1 worker B, 2 verifier A, 3 verifier B. Credential threshold 4 of 4, account threshold 1. **The hirer has no key on the escrow.** The indexes are contiguous because the Concordium SDK numbers a credential's signatures by position; the verifiers keep indexes 2 and 3.
- Release: worker (both keys, live) + verifier A + verifier B, each verifier only after reading the contract's recorded decision.
- No-show refund: at accept the worker's browser pre-signs, with both worker keys, one fixed transfer (escrow nonce 1, the whole wage, to the hirer's paying account, memo `QHR3:<taskId>`, 4 signatures, expiry deadline + 45 days; the node has no expiry cap and accepted such a transaction). The API stores both pre-signatures. After deadline + 24 h the contract allows `attest_refund`; the hosted sweeper attests and executes the refund with verifier A (Render) and verifier B (Vercel), with no hirer key and no live worker. After a release, nonce 1 is used and the stored refund is refused ("Duplicate nonce").
- Why this closes E4b for v3: E4b was hirer + both worker keys + one verifier. The hirer has no key on a v3 escrow, so that set cannot exist (probe C4). Every 1-, 2- and 3-key subset is refused by the node (probe C3, 14 subsets, each with an honest and a forged-header variant); the team alone (verifier A + B), even with the two pre-signatures, can only submit the fixed refund to the hirer (probe C5).
- Hirer approval: with no hirer key on the escrow, verifier A checks the hirer's approval signature against the agent public key announced at hire (carried in the attest request). A policy input, not a custody key.
- Honest limits: on the hosted demo the worker is a labelled TEAM DEMO account, so the team holds both worker keys there; what remains for v3 is the worker (both keys) and both verifier services colluding, which only Protocol-Level Locks remove. The same operator still runs both verifier services.
- Live proof: `evidence/custody-v3-2026-12-06T00-13-10-767Z.json` (probes C1 to C8: deploy `5541e076…`, pre-signed refund `14ba08e9…`, release `ab7431b8…`), the hosted release `evidence/custody-v3-hosted-*.json` (task T-5fefb6d5fb), the hosted no-show `evidence/no-show-v3-*.json`. Reproduce the probes with `pnpm tsx scripts/custody-v3-live.ts`.
- v1 and v2 tasks keep their escrow. The hosted sweeper does not refund v2 tasks alone: it only opens the refund request and the v2 refund needs the hirer's agent signature.

## The question
Before custody v2, the escrow had 4 keys (agent, worker, verifier A, verifier B) with threshold 3. The team holds the agent key and both verifier keys, which met the threshold, so the operator could move a wage. Two constraints pull against each other:
1. Release must need a key the team does not hold.
2. A no-show refund (the worker accepted and never sent a proof) must work without the worker, because the worker is the absent party.

## What the protocol offers today (read and cited)
| Fact | Source |
|---|---|
| Native multi-sig: an account has credentials, each with keys and a signature threshold; "The node will reject the transaction if the threshold of signatures is not met." | Concordium docs, Multi-sig: https://docs.concordium.com/en/mainnet/tools/multi-sig.html |
| Protocol-Level Locks (PLLs) "let the protocol hold funds and release them only when the job is done"; they reach public testnet in mid-December and mainnet in January | Town Hall #6 recap: https://www.concordium.com/article/concordium-town-hall-6-recap ; community Q&A: https://medium.com/@concordium/concordium-town-hall-6-community-q-a-492924dc10f9 |
| "PLL Simple": the PLT stays in your custody while locked and earmarked; only the designated account can release it. "PLL Enhanced": each lock function authenticated by a smart contract (Mar 2027) | Roadmap: https://www.concordium.com/roadmap |
| Testnet runs protocol 10 today (read live from the node), so PLLs are not available for this hackathon. The sponsor's `locks/` example needs the web-sdk 13 alpha | `concordium-dapp-examples` at commit 2ea79d9: https://github.com/Concordium/concordium-dapp-examples/tree/2ea79d9/locks |
| Scheduled transfers lock CCD only, and the locked amount already belongs to the recipient (not an escrow for a PLT wage) | https://docs.concordium.com/en/mainnet/docs/guides/scheduled-release.html ; https://docs.concordium.com/en/mainnet/tools/transactions.html |
| EUDemo token lists: allowList on, denyList off; list changes are governance operations by Concordium's governance account, not ours | PLT docs: https://docs.concordium.com/en/mainnet/docs/plt/index.html (token module state read live on testnet) |
| Transaction expiry has no upper bound in the node; only an expired transaction is refused | `concordium-node`, `TransactionVerification.hs`: https://github.com/Concordium/concordium-node/blob/main/concordium-consensus/src/Concordium/TransactionVerification.hs |

## Designs considered (ranked)
| Rank | Design | Team alone can move a wage? | No-show refund | Verdict |
|---|---|---|---|---|
| 1 | **v2: 5 keys [agent, worker, verifierA, verifierB, workerB], threshold 4, refund pre-signed by the worker at accept** | Only the pre-signed refund: whole wage, back to the hirer, as escrow nonce 1 | Works without the worker | **Chosen** |
| 2 | Protocol-Level Locks | No (protocol enforced) | Lock condition | Not on testnet before the deadline (protocol 10); adopt when live |
| 3 | Independent third key holder | No | Holder co-signs | No independent holder is available; would be a new party |
| 4 | Threshold 4 of 4 | No | Needs the absent worker | Breaks the refund |
| 5 | Scheduled transfer | n/a | n/a | CCD only; the amount belongs to the recipient |
| 6 | Token allow/deny lists | n/a | n/a | Governance only |
| 7 | A contract holding the wage | n/a | n/a | Breaks "no contract ever holds funds" |

## Custody v2 in detail
- Keys: index 0 agent, 1 worker, 2 verifier A, 3 verifier B, 4 worker B (the worker's second key, generated in the worker's browser). Credential threshold 4, account threshold 1.
- The team holds 3 keys (0, 2, 3): below the threshold. Every 4-key set contains at least one worker key and at least one verifier key.
- Release: worker + worker B + verifier A + verifier B (the verifier co-signs only after reading the contract's recorded decision).
- Refund: agent + verifier A + verifier B + the worker's pre-signature with key 1. At accept the worker checks and signs one fixed transfer: escrow nonce 1, the whole wage, recipient the hirer's agent account, memo `QHR2:<taskId>`, 4 signatures, expiry deadline + 45 days. The escrow is not created until that pre-signature is stored.
- Residual limit, stated plainly: the team can return the wage to the hirer early, before payout, using that pre-signature. It cannot send the wage anywhere else, change the amount, or use it after a release (nonce 1 is spent). Hirer and worker (both keys) together with one verifier key could still move a wage at protocol level; "the contract records its decision first" stays verifier policy until Protocol-Level Locks.
- Tasks created before custody v2 keep the 4-key threshold-3 shape and are labelled as such.

## Live proof (Concordium testnet, 2026-12-04)
| Probe | What | Result | Tx |
|---|---|---|---|
| C1 | create escrow 1 (5 keys, threshold 4) | created | `61b51d6399d80e210f1eb64cb6211d19f004607a1f7d0f5853014b8112270b83` |
| C2 | fund escrow 1 | funded | `2ef39a5c575debba15781c3220f9fe6a8f0ed51827e22b68d743fba75183befe` |
| C3 | team keys alone pay a team account | refused by the node | none (refused before a tx exists) |
| C4 | team keys + the pre-signature, redirected | refused | none |
| C5 | team keys + the pre-signature, other amount | refused | none |
| C6 | hirer + both worker keys, no verifier key | refused | none |
| C7 | the pre-signed no-show refund | wage back to the hirer | `30c6ed74f92e6d9c075ebad7cf1ce47ebcea07380358ed137fe0831f1396a352` |
| C8 | escrow 2: worker + worker B + both verifiers release | wage to the TEAM DEMO worker | deploy `a65a85d3a10699ac7514a30f47df6c1cbbd7914d9d63ea576fcd23b1e987a364`, fund `0bd7928db0c4461575876954f4a6078dd2f1c444d53ec6fb8aebd6c56ebe4022`, release `c55d464a91060f51b3a51c109375f1133b16f1d81f40f5ce6d65ff5d0d1b7b55` |
| C9 | escrow 2's pre-signed refund after the release | refused ("Duplicate nonce") | none |

Accounts are team test accounts (TEAM DEMO). Script: `scripts/custody-v2-live.ts`; unit tests: `packages/chain/test/custody-v2.test.ts`.
