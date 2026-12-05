# @qhands/verify

Re-check QHands claims yourself. No keys and no account are needed, and the QHands API is not trusted.

```
npx @qhands/verify day 2026-12-03 --api https://<qhands-api> --chain
npx @qhands/verify receipt receipt.json --chain <anchor-tx-hash>
npx @qhands/verify escrow <account> --agent <hex> --worker <hex> --verifier-a <hex> --verifier-b <hex>
```

- `day` verifies the SLH-DSA (hash-based) signature of the daily Merkle root, recomputes the root from the sealed events, checks every ML-DSA-65 seal half, follows the link to the previous day, and with `--chain` compares the Concordium RegisterData (`QH1R` + record hash) and block hash. Ed25519 is not trusted at any step.
- `receipt` verifies the Ed25519 + ML-DSA-65 hybrid envelope and optionally the `HND1` anchor.
- `escrow` reads the account from the chain and checks the keys and credential threshold of its custody version: 5 keys and threshold 4 when `--worker-b` is given (custody v2), else 4 keys and threshold 3.

Status: prepared for publishing, NOT published. Testnet only.
