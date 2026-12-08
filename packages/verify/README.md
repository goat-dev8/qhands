# qhands-verify

Re-check QHands claims yourself. No keys and no account are needed, and the QHands API is not trusted. Concordium **testnet** only.

```
npx qhands-verify claims                     # every public claim of the testnet deployment, PASS / FAIL / UNKNOWN
npx qhands-verify task T-a3509b4611 --chain   # a refunded task, verified by its refund chain
```

Or from the QHands repository: `pnpm install && node scripts/build-verify.mjs && node packages/verify/dist/cli.js task T-35c9f4f4d8 --chain`.

Commands (API default `https://qhands-api.onrender.com`, or `$QHANDS_API_URL`):

```
qhands-verify day 2026-12-04 --chain [--history-key SHA256]     daily history root
qhands-verify seal 2026-12-04 <sealId> --chain                    inclusion proof of one sealed event
qhands-verify task T-35c9f4f4d8 --chain [--strict]                released: receipt, Q-Seals, anchor; refunded: the refund chain
qhands-verify receipt receipt.json --chain <anchor-tx-hash>
qhands-verify claims [--json] [--only L1,L10]                     all 21 public claims + a made-up-hash control; exit 1 on any FAIL
qhands-verify claims --network mainnet --dry [--json]             which checks would pass on mainnet today, which need a deploy (read-only)
qhands-verify registry 1716 [--network testnet|mainnet]           registry record, wallet binding and badge verdict
qhands-verify registry --sample 1716 1722 [--out sample.json]     badge verdicts of several tokens (token ids and verdicts only)
qhands-verify reconcile                                           re-derives every hosted task's money movements from the chain
qhands-verify escrow <account> --agent <hex> --worker <hex> --verifier-a <hex> --verifier-b <hex> [--worker-b <hex>]   # custody v1, or v2 with --worker-b
qhands-verify escrow <account> --custody v3 --worker <hex> --worker-b <hex> --verifier-a <hex> --verifier-b <hex>   # custody v3 (no --agent)
```

- `day` verifies the SLH-DSA (hash-based) signature of the daily Merkle root, recomputes the root from the sealed events, checks every ML-DSA-65 seal half, follows the link to the previous day, and with `--chain` compares the Concordium RegisterData (`QH1R` + record hash) and block hash. Ed25519 is not trusted at any step.
- `claims` re-runs the 21 public claims (L1-L20 and L7b) against the hosted services, the public testnet node and public REST endpoints, in under 90 seconds. Control `C0` asks for a made-up transaction hash, which must come back absent. UNKNOWN means a hosted dependency or the node did not answer (429, 5xx, timeout); it is not a pass. L21-L23 are hooks that report SKIP until the facts they need are published.
- `claims --network mainnet --dry` reads the mainnet registry `<10082,0>`, CIS-8 `<10081,0>` and the official badge check (a badge answered for another network is a FAIL), and lists which claims need a mainnet deploy. Nothing is sent.
- `registry` compares the registry contract's record of a token (owner, status, agent URI, metadata hash, agent wallet) with the official badge check.
- `reconcile` reads `/audit` and `/tasks`, then re-derives from the chain every fund (amount, sender), release (recipient, memo), refund (recipient, memo) and escrow key structure, and prints each mismatch.
- `seal` checks that one sealed event is in the signed root with a Merkle inclusion path.
- `task` verifies the Ed25519 + ML-DSA-65 receipt, that the recorded anchor data is `HND1` + the receipt envelope hash, every Q-Seal of the task, and with `--chain` reads the anchor back from the node. A **refunded** task has no completion receipt; with `--chain` it is verified by its refund chain: `attest_refund` on the policy contract (and `view_task` says Refunded), refund memo `QHR3:<task>` (custody v3) or `HND1A:<attest tx>` (v1/v2), recipient = the account that funded the escrow, amount = wage, signed by keys 0,1,2,3. When a task carries an owner-consent transaction, `--chain` also checks it: RegisterData `QHC1` + question hash, sent by the registry owner of the agent token, fund memo `QHF1:<consent tx>`, and the same consent inside the signed receipt; otherwise it prints "consent: not used".
- `escrow` reads the account from the chain and checks the keys and credential threshold of its custody version: custody v3 is 4 keys {worker 0, worker B 1, verifier A 2, verifier B 3}, credential threshold 4 and **no agent key** (`--custody v3`, or detected when `--agent` is omitted and `--worker-b` is given); custody v2 is 5 keys and threshold 4 with `--agent` and `--worker-b`; else custody v1, 4 keys and threshold 3. `--custody v1|v2|v3` forces a version.

Chain reads use only the Concordium SDK and a public node (default `grpc.testnet.concordium.com:20000`; `--grpc host:port` or `$QHANDS_GRPC` for another one). When the node is unreachable or rate-limits, transaction reads fall back to the public wallet-proxy REST API; checks that need the node itself (signer sets, contract views, key structures) print SKIP, and `--strict` turns a SKIP into exit 2. The CLI holds no key, seed or configuration code (a test checks the bundle for that).

Exit code 0 only when every check passes, 1 when a check fails, 2 on usage or network errors. Pin keys (`--history-key`, `--service-key`) to remove trust in the API's key claims.
