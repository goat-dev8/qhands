# qhands-verify

Re-check QHands claims yourself. No keys and no account are needed, and the QHands API is not trusted. Concordium **testnet** only.

```
npx qhands-verify task T-35c9f4f4d8 --chain
```

Or from the QHands repository: `pnpm install && node scripts/build-verify.mjs && node packages/verify/dist/cli.js task T-35c9f4f4d8 --chain`.

Commands (API default `https://qhands-api.onrender.com`, or `$QHANDS_API_URL`):

```
qhands-verify day 2026-12-04 --chain [--history-key SHA256]     daily history root
qhands-verify seal 2026-12-04 <sealId> --chain                    inclusion proof of one sealed event
qhands-verify task T-35c9f4f4d8 --chain                           receipt, Q-Seals and anchor of one task
qhands-verify receipt receipt.json --chain <anchor-tx-hash>
qhands-verify escrow <account> --agent <hex> --worker <hex> --verifier-a <hex> --verifier-b <hex> [--worker-b <hex>]   # custody v1, or v2 with --worker-b
qhands-verify escrow <account> --custody v3 --worker <hex> --worker-b <hex> --verifier-a <hex> --verifier-b <hex>   # custody v3 (no --agent)
```

- `day` verifies the SLH-DSA (hash-based) signature of the daily Merkle root, recomputes the root from the sealed events, checks every ML-DSA-65 seal half, follows the link to the previous day, and with `--chain` compares the Concordium RegisterData (`QH1R` + record hash) and block hash. Ed25519 is not trusted at any step.
- `seal` checks that one sealed event is in the signed root with a Merkle inclusion path.
- `task` verifies the Ed25519 + ML-DSA-65 receipt, that the recorded anchor data is `HND1` + the receipt envelope hash, every Q-Seal of the task, and with `--chain` reads the anchor back from the node.
- `escrow` reads the account from the chain and checks the keys and credential threshold of its custody version: custody v3 is 4 keys {worker 0, worker B 1, verifier A 2, verifier B 3}, credential threshold 4 and **no agent key** (`--custody v3`, or detected when `--agent` is omitted and `--worker-b` is given); custody v2 is 5 keys and threshold 4 with `--agent` and `--worker-b`; else custody v1, 4 keys and threshold 3. `--custody v1|v2|v3` forces a version.

Chain reads use only the Concordium SDK and a public node (default `grpc.testnet.concordium.com:20000`; `--grpc host:port` or `$QHANDS_GRPC` for another one); the CLI holds no key, seed or configuration code (a test checks the bundle for that).

Exit code 0 only when every check passes, 1 when a check fails, 2 on usage or network errors. Pin keys (`--history-key`, `--service-key`) to remove trust in the API's key claims.
