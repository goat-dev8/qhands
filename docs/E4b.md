# E4b: what it is, who can use it, and how custody v3 closes it

**Status (6 Dec 2026).** E4b is **closed for custody v3 tasks** (every task created from the v3 deployment on): the escrow has no hirer key, so the set "hirer + both worker keys + one verifier key" cannot be assembled. E4b is **still open for tasks created under custody v1 and v2**, which keep their old escrow. What remains for v3 tasks is the **worker (both keys) and both verifier services colluding**. Protocol-Level Locks (Concordium, January to March 2027) are the end state: only they remove that last case.

**What E4b was.** E4b is the one signer set that did not need both verifier keys: the hirer's own agent key + a worker key + ONE verifier key. It could not be used by an outsider, by the team alone, or by the worker alone; the party able to use it was the hirer. We disclosed it and proved it with a real transaction on the **custody v1** escrow (4 keys, threshold 3; the set was agent + worker + verifier A): testnet [`7af72bfe…`](https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401). **On custody v2** (5 keys, threshold 4) the same collusion set (hirer key + both worker keys + one verifier key) meets threshold 4 by arithmetic, so the node should accept it, but we **never probed that set on v2**.

The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. For custody v3 tasks a hirer, worker and one verifier colluding (E4b) cannot be assembled; for v1 and v2 tasks, until Protocol-Level Locks ship, a hirer, worker and one verifier colluding could still move it without the contract (E4b, disclosed).

## The keys (custody v3, every new task)

| Index | Key | Who holds it |
|---|---|---|
| 0 | worker | the worker's browser (self-custody) |
| 1 | worker B | the worker's browser (a second, separate key) |
| 2 | verifier A | the QHands verifier service (Render) |
| 3 | verifier B | the separate verifier-B service (Vercel, own host and secrets) |

The account's credential threshold is **4 of 4 distinct keys** (Concordium checks this at the protocol level). **The hirer has no key on the escrow.** The indexes are contiguous 0 to 3 on purpose: the Concordium SDK numbers the signatures of a credential by position, so a gap would make the deployment fail. The verifiers keep the indexes 2 and 3 they had in v1 and v2. A task is v3 when its escrow has no `agent` key; on chain it is credential threshold 4 with key indexes 0,1,2,3 (v1: threshold 3, keys 0,1,2,3; v2: threshold 4, keys 0,1,2,3,4).

## How v3 moves a wage

- **Release** = the worker (both keys, live, in the worker's browser) + verifier A + verifier B. Each verifier signs only after reading the contract's recorded decision; the worker signs a transfer whose digest the browser recomputed itself.
- **No-show refund** = two stored worker pre-signatures + verifier A + verifier B, after `attest_refund`. At accept the worker's browser pre-signs, with **both** worker keys, one fixed transfer: the whole wage, to the hirer's paying account, as the escrow's first transaction (nonce 1), memo `QHR3:<taskId>`, expiring 45 days after the deadline. The API stores both pre-signatures. The contract allows a no-proof refund only after deadline + 24 h. The hosted API sweeper then attests the refund and executes it with both verifier services: no hirer key, no client or driver process and no live worker is needed. Because a worker key can sign only one transfer at nonce 1, a pre-signed refund is dead once a release has used that nonce (recorded below).
- The earlier external review objected that a v3 escrow cannot refund because "workerB never pre-signs". That objection is answered: the worker pre-signs the refund with **both** keys at accept, and the refund was completed on testnet on the probe escrow by exactly that signer set (tx `14ba08e9…`, below).

### Which sets can move the wage on a v3 escrow

| Set | Result |
|---|---|
| any 1, 2 or 3 of the 4 keys (14 subsets), honest header or a header claiming 4 signatures | **refused by the node** (live on `/attack`, 14 cases) |
| the old E4b set: a hirer key + both worker keys + one verifier key | **cannot exist**: no hirer key is on the account, so a hirer signature at any slot is refused (live on `/attack`) |
| the team alone (verifier A + B) | refused; with the two worker pre-signatures it can only submit the fixed refund to the hirer; redirected, another amount, or one pre-signature only: refused (live on `/attack`) |
| worker + worker B + A + B | the normal release, after the `qhands_policy` contract recorded its decision |
| two worker pre-signatures + A + B | the fixed no-show refund to the hirer, after deadline + 24 h |

### Live proof (Concordium testnet, real transactions; evidence in `evidence/custody-v3-*.json`, `evidence/custody-v3-hosted-*.json`)

- Probe matrix on a real v3 escrow (`4h1maQsr3ciXgYkC5vcXGSNucQx3MJ26Gtucue25ASoQeyuD4f`, deploy [`5541e076…`](https://ccdexplorer.io/testnet/transaction/5541e0762edc9bdf9aeee334be1a011b94bd4642ea817658ce5612c963c77468)): all 14 subsets x 2 header variants refused; the E4b set refused; the team alone refused; the fixed pre-signed refund (2 worker pre-signatures + A + B) accepted, [`14ba08e9…`](https://ccdexplorer.io/testnet/transaction/14ba08e9e247be34b4a117d77e2aee0c0a4ed165b0099a76c924bc9b1d2e1808), and the hirer balance rose by the wage.
- A release signed by keys 0, 1, 2, 3 ([`ab7431b8…`](https://ccdexplorer.io/testnet/transaction/ab7431b80b42010a2e1abc0ab7b44a8eedcee6f222fb2b183e6ddeb75da2f62b)); after it the pre-signed refund is refused by the node with "Duplicate nonce".
- A hosted release through both services (A on Render, B on Vercel), task T-5fefb6d5fb: release [`6e2c934d…`](https://ccdexplorer.io/testnet/transaction/6e2c934dbdd56598286804ea5e68183ac7066d6c5394a33b5bf1f81bbd06314b), signer set [0,1,2,3].
- A hosted no-show whose refund is completed by the sweeper alone: **landed** on 8 Dec 2026 22:08 UTC, task T-a3509b4611: refund [`53f010cf…`](https://ccdexplorer.io/testnet/transaction/53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50) (1.0 EUDemo back to the account that funded the escrow, memo `QHR3:T-a3509b4611`, signer set [0,1,2,3]) after attest_refund [`14a6e2d3…`](https://ccdexplorer.io/testnet/transaction/14a6e2d37c96dd603ceac32b4d0a44baa0764121d1d8bdacbdbb3c01560eebe5); no hirer key and no worker key used after the start (`evidence/no-show-v3-2026-12-08T22-09-51-764Z.json`). It was due 7 Dec 00:34 UTC; both verifiers refused it until the recipient-rule fix in commit `509d138` (the task was posted by the owner account and funded by the paying account; see `JUDGES.md` R18).

## What v3 does NOT claim (read this)

- **On the hosted demo the worker is a labelled TEAM DEMO account, so the team holds both worker keys** (the demo has to sign for the worker). A hosted demo run therefore does not show worker-side independence; it shows that the design works on chain. The worker-held keys run with a real browser holding both worker keys is a separate, labelled team test account. A real worker's keys never leave the worker's browser.
- **What remains is the worker (both keys) and both verifier services colluding.** The worker holds two keys and each verifier service holds one; the same operator still runs both services today. Protocol-Level Locks are the end state.
- **The hirer's approval is not a custody key.** With no hirer key on the escrow, verifier A checks the hirer's approval signature against the agent public key announced at hire, passed in the attest request. This is a policy input checked by the service, not something the chain enforces.
- v1 and v2 tasks are unchanged. For them E4b stays open as described below. The hosted sweeper does **not** refund v2 tasks by itself: it only opens the refund request, and the v2 refund still needs the hirer's agent signature from a process that holds that key.

## E4b on custody v1 and v2 tasks (unchanged)

On a v2 escrow the keys are 0 agent, 1 worker, 2 verifier A, 3 verifier B, 4 worker B (threshold 4 of 5). The set {0, 1, 4, 2} or {0, 1, 4, 3} (**hirer + worker + ONE verifier**) is E4b. It needs the hirer's own key: a hirer that signs to pay its own worker early is paying the person it hired without the photo check; it becomes more than that only when someone other than the hirer holds the agent key. The verifier service enforces the order (it reads `view_task` and sends `attest_*` before it co-signs, and verifier B reads the same decision again on its own), but the chain itself accepts E4b on those tasks. On v1 tasks (4 keys, threshold 3) the team alone holds the threshold; they keep that shape.

## Other proposals (status after external review)

1. **Two credentials on the escrow account. Not a fix.** Splitting into V = {verifier A, verifier B} (2 of 2) and P = {agent, worker} (1 of 2) with an account threshold of 2 **regresses** team-alone protection: the team holds the agent key and both verifier keys and could move a locked wage with no worker. Not used.
2. **Protocol-Level Locks (Concordium, January to March 2027).** The lock itself holds the wage, and only the contract's recorded decision releases it. This is the end state, so the verifier's role becomes a witness, not a gate. **Only Protocol-Level Locks close the last remaining case (worker + both verifier services).**

Not used, on purpose: a smart contract that holds the wage. Our rule is that no QHands contract holds funds; the contract records the decision and the escrow account holds the test tokens.

## v15: verifier B is an independent signer

Before v15 both verifier keys (A and B) lived in one service. That meant the normal "both verifiers agree" check was one process agreeing with itself, and E4b needed only that one service to slip once. Verifier B is now its own service (`apps/verifier-b`):

| | Verifier A (`qhands-verifier`) | Verifier B (`qhands-verifier-b`) |
|---|---|---|
| Host | Render (free) | Vercel (free Hobby): separate provider, separate secrets |
| Escrow key | A only (key index 2) | B only (key index 3) |
| HMAC secret with the API | `VERIFIER_HMAC_SECRET` | `VERIFIER_B_HMAC_SECRET`, a different value (the API refuses to start if they are equal) |
| Database / key file | Postgres, encrypted key file, own KEK | none (each task key is re-derived from its root key) |
| Policy key (sends `attest_*`) | yes | no, read-only |
| What it checks before it signs | the escrow on chain, the party signature, the policy decision | the same, read again by itself: `view_task` and `view_config` at the last finalized block on the task's own policy instance, the attest transaction on chain (sent by the account the contract names, to that instance, for that task), and the PLT memo (`HND1A:<attest tx>`) |
| Refusal when something differs | named error (`no_attest`, `bad_attest`, `bad_memo`, `bad_policy_state`, `bad_transfer`, `bad_escrow`, ...) | the same named errors; B cannot be configured to skip the policy decision |

The API asks both services separately and joins the two signatures; if either one refuses, nothing is signed and the refusal names the service. Thresholds are unchanged (v2: 4 of 5).

**What this changes for E4b.** The E4b set (hirer + both worker keys + ONE verifier key) now needs the hirer, the worker, **and one verifier operator who signs against its own checks**. A single process slip no longer moves both verifier signatures, and a verifier signing off-policy is a deliberate act by that verifier's own service and secrets, not a side effect of the other one. Today the same team still runs both services, so "independent" is a property of the deployment (separate host, secrets, code path and database), not yet of the operator. Running B by a different party is the step that makes it organizational.

**It is still not closed.** One verifier key plus the hirer and the worker is still four keys, and the node accepts them without any contract decision. This stays open until Protocol-Level Locks hold the wage.

Hosting status (5 Dec 2026): live. Verifier B runs on Vercel as serverless functions (`https://qhands-verifier-b.vercel.app/api`), the API (Render) holds its own HMAC secret for it, and hosted verifier A no longer holds key B (`VERIFIER_ROLE=a`). `check:live` claim L18 checks it from outside. The same operator still runs both providers' accounts. See `KEY_MAP.md`.

### Replay protection without a database

Verifier B has no database, so its replay defence is: (1) the HMAC covers method, path, a timestamp and the body hash, and a request older or newer than 60 s is refused; (2) each function instance remembers the signatures it has seen for 120 s and refuses a repeat. A serverless platform can route a replay to a fresh instance with an empty cache, so (2) is best effort. This is why a replay is harmless: a co-sign request can only be answered with a signature over the digest of the exact transfer in the request, and that transfer is checked against the chain (the escrow, the amount, the recipient, the worker signature, the attest transaction and the memo). Ed25519 signing is deterministic, so the same request always yields the same signature (a test asserts the second answer is byte-identical to the first). The replayer learns nothing new and can only obtain a signature the service had already given, over a transfer that was already approved; to turn it into a payment one would still need the other four keys of the escrow. The one-direction rule ("never both release and refund") does not live in B's memory either: the contract's task is Released or Refunded, never both, and B reads that state before it signs.
