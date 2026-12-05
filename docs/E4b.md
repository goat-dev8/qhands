# E4b: what it is, who can use it, and how it closes

**Short version.** E4b is the one 4-key set on a custody v2 escrow that does not need both verifier keys: the **hirer's own agent key + both worker keys + one verifier key**. It cannot be used by an outsider, by the team alone, or by the worker alone. It needs the hirer's key, so the only "victim" would be the hirer paying its own worker. We disclose it, we prove it with a real transaction, and below are the two ways it closes on the protocol.

The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.

## The keys (custody v2, every new task)

| Index | Key | Who holds it |
|---|---|---|
| 0 | agent | the hirer's agent (MCP process; in the hosted demo the operator runs it) |
| 1 | worker | the worker's browser |
| 2 | verifier A | the QHands verifier service |
| 3 | verifier B | the QHands verifier service (separate key) |
| 4 | worker B | the worker's browser |

The account's credential threshold is 4 of 5 distinct keys (Concordium checks this at the protocol level).

## Which 4-key sets can move the wage

| Set | Needs | Meaning |
|---|---|---|
| {1, 2, 3, 4} | worker + both verifiers | the normal release, after the `qhands_policy` contract approved |
| {0, 2, 3, x} | hirer + both verifiers + a worker key | not possible without the worker |
| {0, 1, 4, 2} or {0, 1, 4, 3} | **hirer + worker + ONE verifier** | **E4b** |
| {0, 2, 3} + nothing | team alone (agent in the demo, both verifiers) | only 3 keys: **refused by the node** (live on /attack) |

Every single key and every pair is refused by the node (15 live checks on `/attack`, run them yourself). E4b itself is recorded, not re-run: testnet transaction [`7af72bfe…`](https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401).

## Why it needs the hirer's own key, and why that matters

- The set includes key 0, the **hirer's agent key**. A hirer that signs to pay its own worker early is not attacking anyone: it is paying the person it hired, without the photo check.
- The worker must sign too (keys 1 and 4), so the worker cannot be robbed this way, and the wage cannot go to a third party without the worker.
- The only case where this is more than "the hirer pays early" is when **someone other than the hirer holds the agent key**. In the hosted demo the operator runs agent 1716's key. In production the agent key stays with the agent's owner (their wallet or HSM), never with QHands.
- Today the order "the contract decides first" is enforced by the verifier service: it reads `view_task` from the `qhands_policy` contract and sends `attest_release` / `attest_refund` before it co-signs, and it never signs with only one of its two keys.

## How it closes on the protocol (proposals, not deployed)

1. **Agent-key-free escrow (custody v3).** Build the escrow from {worker, workerB, verifier A, verifier B} only, threshold 4, and have the worker pre-sign the no-show refund to the hirer at accept (the pre-signed refund already exists for no-shows). Then the only valid set is all four, both verifiers are always required, and there is no hirer + one verifier path at all. Cost: a factory change, tests, a re-run of the `/attack` grid and the self-custody probe. The hirer keeps control through the contract decision and the pre-signed refund.
2. **Two credentials on the escrow account.** Concordium accounts can hold several credentials, each with its own key threshold, plus an account threshold over the credentials. Credential V = {verifier A, verifier B}, 2 of 2; credential P = {agent, worker}, 1 of 2; account threshold 2. Every move then needs both verifiers plus one party; hirer + worker + one verifier is refused by the node. Cost: a second credential deployment per escrow (from an identity), plus the same re-run of the probes.
3. **Protocol-Level Locks (Concordium, January to March 2027).** The lock itself holds the wage, and only the contract's decision releases it. This is the end state, so the verifier's role becomes a witness, not a gate.

Not used, on purpose: a smart contract that holds the wage. Our rule is that no QHands contract holds funds; the contract decides and the escrow account holds the test tokens.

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

**It is still not closed.** One verifier key plus the hirer and the worker is still four keys, and the node accepts them without any contract decision. This stays open until the escrow shape changes (the two proposals above) or Protocol-Level Locks hold the wage.

Hosting status (5 Dec 2026): live. Verifier B runs on Vercel as serverless functions (`https://qhands-verifier-b.vercel.app/api`), the API (Render) holds its own HMAC secret for it, and hosted verifier A no longer holds key B (`VERIFIER_ROLE=a`). `check:live` claim L18 checks it from outside. The same operator still runs both providers' accounts. See `KEY_MAP.md`.

### Replay protection without a database

Verifier B has no database, so its replay defence is: (1) the HMAC covers method, path, a timestamp and the body hash, and a request older or newer than 60 s is refused; (2) each function instance remembers the signatures it has seen for 120 s and refuses a repeat. A serverless platform can route a replay to a fresh instance with an empty cache, so (2) is best effort. This is why a replay is harmless: a co-sign request can only be answered with a signature over the digest of the exact transfer in the request, and that transfer is checked against the chain (the escrow, the amount, the recipient, the worker signature, the attest transaction and the memo). Ed25519 signing is deterministic, so the same request always yields the same signature (a test asserts the second answer is byte-identical to the first). The replayer learns nothing new and can only obtain a signature the service had already given, over a transfer that was already approved; to turn it into a payment one would still need the other four keys of the escrow. The one-direction rule ("never both release and refund") does not live in B's memory either: the contract's task is Released or Refunded, never both, and B reads that state before it signs.
