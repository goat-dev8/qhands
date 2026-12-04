# hands_policy

On-chain policy contract for Hands (an AI agent hires a verified human). Concordium **testnet only**.

**The contract holds no CCD and no tokens.** No entrypoint is `payable`, so the host rejects any call or init that attaches CCD (tested for every entrypoint). Wages sit in a native multi-key escrow account. The verifier service co-signs a release or refund of that account only after the matching `attest_release` / `attest_refund` transaction here has succeeded on chain. The PLT transfer memo then carries that attest tx hash, so a replay tool can join the two.

## What is enforced on chain

| Decision point | Check |
|---|---|
| `post_task` | Cross-contract read of CIS-8004 `agentOf` on the registry (`<12802,0>` on testnet): the token must exist, be **Active**, and the sender must be the token **owner** or its registered **agent wallet**. Registry unreachable or malformed answer: fail closed (`RegistryCallFailed`). |
| `accept` | Worker has a record from the verifier that has not expired, residence matches the task country (`00` = anywhere), worker is not the task's agent account or escrow, task is `Posted` and before its deadline. |
| `submit_proof` | Only the task's worker, status `Accepted`, before the deadline. |
| `attest_release` | Verifier only, status `ProofSubmitted`. **Re-checks at payment time**: the worker record (not expired, residence) and the agent token (registry read, still Active). |
| `attest_refund` | Verifier only. Either `now > deadline + 24 h` with no proof, or a dispute resolved for the agent (`dispute_for_agent`, only once a worker has taken the task). |
| `blind_commit` / `blind_reveal` | Two different verified workers commit `sha256(answer_hash ‖ salt)`; reveals open only after both commits; a match sets `matched = true`, a mismatch `false`. |

## Admin powers (deliberately tiny)

`admin` can only `set_paused` (stops **new** `post_task` calls; existing tasks keep running) and `set_verifier`. There is **no entrypoint** that lets the admin change, cancel, release, refund or delete any task (tested: every task entrypoint rejects the admin, and a set of plausible admin entrypoint names do not exist). The admin may not be the verifier (`SameRole`, enforced at init and in `set_verifier`). The sponsor account must also be a different account from both; the contract cannot see the sponsor, so `scripts/run_testnet.ts` checks that all roles are distinct accounts.

## Entrypoints

`record_worker`, `post_task`, `accept`, `submit_proof`, `attest_release`, `attest_refund`, `blind_commit`, `blind_reveal`, `set_paused`, `set_verifier`; views `view_task`, `view_worker`, `view_config`. Every state change logs an `Event` (see `src/lib.rs`).

Deviation from the spec text: `Task.agent_token` is a `u64` (the registry's `TokenIdU64`, wire form `0x08 + u64 LE`), not a generic `TokenIdVec`, because the registry only issues u64 token ids. `post_task` assigns the task id itself (`next_task_id`, starting at 1) so nobody can squat ids.

## Reject codes (frozen order)

`-1 ParseError, -2 NotAdmin, -3 NotVerifier, -4 NotWorker, -5 SenderNotAccount, -6 SameRole, -7 Paused, -8 InvalidParam, -9 AgentNotFound, -10 AgentNotActive, -11 NotAgentController, -12 RegistryCallFailed, -13 WorkerNotVerified, -14 WorkerExpired, -15 WrongResidence, -16 SelfDealing, -17 PastDeadline, -18 BadStatus, -19 TaskNotFound, -20 WorkerNotFound, -21 RefundNotDue, -22 AlreadyCommitted, -23 BlindFull, -24 RevealTooEarly, -25 NoCommit, -26 BadReveal, -27 AlreadyRevealed`

A test (`reject_codes_match_declaration_order`) pins this list to the enum.

## Build and test

```
cd contracts/hands_policy
cargo concordium build --out hands_policy.wasm.v1          # schema is embedded by default
cd mock_registry && cargo concordium build --out hands_mock_registry.wasm.v1 && cd ..
cargo concordium test --out hands_policy.wasm.v1
```

`mock_registry/` is a TEST-ONLY mock CIS-8004 registry with the same `agentOf` byte layout as the real one (including `agent_wallet`). Never deploy it. A verifiable (docker) build was not run, see `EVIDENCE.md`.

## Testnet scripts

`scripts/` (TypeScript, `@concordium/web-sdk` 12.0.3, run with `npx tsx`). They read keys from the local `.env` in-process only; SDK errors go through a redactor. Phases of `run_testnet.ts`: `deploy`, `rotate`, `fund`, `success`, `refusals`, `views`. The registry is only ever **read**: no agent is registered and no `setMetadata` is sent.
