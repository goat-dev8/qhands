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
