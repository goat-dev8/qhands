# Custody options: can the team be unable to move a locked wage while a no-show refund still works?

> **Update, 6 Dec 2026.** The option labelled "v3" below (an escrow without a hirer key) is now built and live for every new task as **custody v3**: keys {worker, worker B, verifier A, verifier B}, threshold 4 of 4, the worker pre-signs the no-show refund with both worker keys at accept and the hosted sweeper completes it. See `CUSTODY_RESEARCH.md` and `E4b.md`. E4b is closed for v3 tasks only.

Status: decided. The owner approved option v2 (5 keys, threshold 4, worker-pre-signed refund) for new tasks; it is live. Research, sources and testnet proof: `CUSTODY_RESEARCH.md`. The analysis below is kept as written before the decision.

## Before custody v2 (testnet)
Escrow account per task: keys {agent, worker, verifier A, verifier B}, credential threshold 3, account threshold 1. The team holds agent + verifier A + verifier B, which is 3 of 4, so the operator alone can move a wage. The contract-first order ("the contract records its decision, then the verifier co-signs") is enforced by our verifier service, not by the protocol, until Protocol-Level Locks. This is stated on the landing page, /judges, /proof, /attack, README and docs.

## What would have to be true
(1) Release must need a key the team does not hold. (2) A no-show refund (the worker accepted and never sent a proof) must work without the worker, because the worker is the party who is absent. (3) Without a protocol-level time lock, any signature set that can refund without the worker is a signature set the team can use at any moment, because the team holds every key except the worker's. So (2) and "the team alone cannot move the wage" contradict each other unless some key that is not the worker's and not the team's takes part.

## Options
| Option | Team alone can move a wage? | No-show refund | Verdict |
|---|---|---|---|
| A. Threshold 4 of 4 (worker key required for release AND refund) | No | Only if the absent worker co-signs: refunds stop working | Breaks the refund guarantee |
| B. Two credentials on the account: release credential (agent, worker, A, B, threshold 4) and a refund credential (agent, A, B, threshold 3); account threshold 1 | Yes, through the refund credential, at any time | Works | Team-only path exists; no gain |
| C. B, but the refund credential needs a key held by someone independent of the team (an independent verifier or a neutral custodian) | No, if that party is really independent | Works while that party is online and willing | Needs an outside party: not available now, and no outside party may be contacted |
| D. Owner's personal device holds one key in both paths | Only if the owner is not counted as "the team", which he is | Works | Does not change who controls it |
| E. Protocol-Level Locks (time-locked, contract-conditional spending) | No | Works at protocol level | Roadmap; not on testnet yet |

## Recommendation
Do not change the live design tonight: option A would silently remove the refund guarantee the product sells, B and D add complexity without removing the operator's ability, C needs a real independent party. Keep the honest statement (the operator could move a wage on testnet; contract-first order is enforced by our verifier service until Protocol-Level Locks). Owner decision: either (1) accept this and keep the statement, (2) accept A for a "no refund without the worker" mode on specific tasks, or (3) find an independent holder for verifier B (option C), after which new tasks can use it.
