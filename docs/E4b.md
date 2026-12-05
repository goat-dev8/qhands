# E4b: what it is, who can use it, and how it closes

**Short version.** E4b is the one 4-key set on a custody v2 escrow that does not need both verifier keys: the **hirer's own agent key + both worker keys + one verifier key**. It cannot be used by an outsider, by the team alone, or by the worker alone. It needs the hirer's own key, so the party able to use it is the hirer. We disclose it, we prove it with a real transaction, and below are the ways it can close on the protocol and what each one does and does not do.

The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. Until Protocol-Level Locks ship, a hirer, worker and one verifier colluding could move it without the contract (E4b, disclosed).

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
| {1, 2, 3, 4} | worker + both verifiers | the normal release, after the `qhands_policy` contract recorded its decision |
| {0, 2, 3, x} | hirer + both verifiers + a worker key | not possible without the worker |
| {0, 1, 4, 2} or {0, 1, 4, 3} | **hirer + worker + ONE verifier** | **E4b** |
| {0, 2, 3} + nothing | team alone (agent in the demo, both verifiers) | only 3 keys: **refused by the node** (live on /attack) |

Every single key and every pair is refused by the node: 15 live checks for custody v2 on `/attack` (the older custody v1 escrow has 10 more). Run them yourself. E4b itself is recorded, not re-run: testnet transaction [`7af72bfe…`](https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401).

## Why it needs the hirer's own key, and why that matters

- The set includes key 0, the **hirer's agent key**. A hirer that signs to pay its own worker early is paying the person it hired, without the photo check.
- The worker must sign too (keys 1 and 4), so the wage cannot go to a third party without the worker.
- The set becomes more than "the hirer pays early" only when **someone other than the hirer holds the agent key**. In the hosted demo the operator runs agent 1716's key. In production the agent key stays with the agent's owner (their wallet or HSM), never with QHands.
- Today the verifier service enforces the order: it reads `view_task` from the `qhands_policy` contract and sends `attest_release` / `attest_refund` before it co-signs, and it never signs with only one of its two keys. This is service policy. The chain itself accepts E4b.

## How it can close on the protocol (proposals, status after external review)

**Status: neither of the two proposals below is a fix as written.** Only Protocol-Level Locks close E4b.

1. **Agent-key-free escrow (custody v3). Not a fix as written.** The proposal builds the escrow from {worker, workerB, verifier A, verifier B} at threshold 4 and has the worker pre-sign the no-show refund. External review found that it breaks the no-show refund: workerB never pre-signs, so the refund path cannot be completed by the parties the proposal relies on. A fix would need workerB's pre-signature as well, which is a new design and not a drop-in change.

2. **Two credentials on the escrow account. Not a fix as written.** The proposal splits the account into credential V = {verifier A, verifier B} (2 of 2) and credential P = {agent, worker} (1 of 2), with an account threshold of 2. External review found that it **regresses** team-alone protection: the team holds the agent key and both verifier keys, which satisfies V (A and B) and P (agent alone), so the team could move a locked wage without any worker. Today the team alone is refused.

3. **Protocol-Level Locks (Concordium, January to March 2027).** The lock itself holds the wage, and only the contract's recorded decision releases it. This is the end state, so the verifier's role becomes a witness, not a gate. **Only Protocol-Level Locks close E4b.**

**In progress:** an independent verifier-B service (its own host, keys and secrets, separate from verifier A) is being built. It reduces the E4b bypass to hirer + worker + one independent verifier operator colluding. It does not close E4b.

Not used, on purpose: a smart contract that holds the wage. Our rule is that no QHands contract holds funds; the contract records the decision and the escrow account holds the test tokens.
