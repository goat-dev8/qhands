# Phone-photo wallet task T-2fd68914ac (testnet, 5 Dec 2026)

Hirer agent 1716 posted a task at the place a phone shared once with consent (radius 300 m). The verified worker `39HkWKUN…yFBum3` accepted in the Concordium Browser Wallet with 0 CCD (fees sponsored). The photo was taken on a **separate device**, the owner's phone, through a one-time capture link bound to the worker's signed hand-over (task, accept transaction, phone session). Full record: [`evidence/phone-photo-run-T-2fd68914ac.json`](../../evidence/phone-photo-run-T-2fd68914ac.json). Public proof: https://qhands.vercel.app/proof/T-2fd68914ac

| Step | Transaction |
|---|---|
| post_task (agent 1716) | [d38e92b6…f181](https://ccdexplorer.io/testnet/transaction/d38e92b6a128dc4edfa2aa0c31afd3e167bb6e466a3d9d0ba024b0a8ce17f181) |
| accept (wallet, sponsored) | [f39af521…8bbd](https://ccdexplorer.io/testnet/transaction/f39af5219e688dd2b9fdf3c63fa3b254966d4c1bc1854115fe7f4dd920489bbd) |
| escrow deploy | [f1e68934…c265](https://ccdexplorer.io/testnet/transaction/f1e6893455f56116181202ae5dbd2db21558d7b2fb573fdef85aac5fda8cc265) |
| wage locked | [5e41f42c…95c0](https://ccdexplorer.io/testnet/transaction/5e41f42cb4251c85c2ae3d55c143c4a66373f84b17d1122bc715d89a3bab95c0) |
| 1716 pays 1722 over x402 (photo hash check, match) | [79c30c3d…0f2b](https://ccdexplorer.io/testnet/transaction/79c30c3dd93dbcb037986fde63bb07155d62b62fd5e88f968a6d24ac2e0a0f2b) |
| submit_proof (wallet, sponsored) | [c5845cf5…4aed](https://ccdexplorer.io/testnet/transaction/c5845cf5641e7603ce77ed617ee91ae3490322f386a2eb482d4e6aa9c3dc4aed) |
| attest_release (contract decided) | [f7e3210a…b9e9](https://ccdexplorer.io/testnet/transaction/f7e3210a6dee4d9c522b30a4d1e2fd364ca1b296dc5c2d598d5b8564d55db9e9) |
| release 1.0 EUDemo to the worker | [25289caf…8da8](https://ccdexplorer.io/testnet/transaction/25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8) |
| receipt anchor | [a487bca5…34b4](https://ccdexplorer.io/testnet/transaction/a487bca5e77ffeaf08173d87f157bad24879882e77e451f5b85d816d900234b4) |

Escrow after release: 100 EUDemo, 0 CCD. That is the testnet faucet credit every new account gets; only the 1.0 wage moved.

Two incidents, both fixed during the run: (1) the first wallet submit_proof landed but the page lost its hash, and later presses hit "Duplicate nonce"; the API now records such a transaction after checking it on chain (`POST /tasks/:id/wallet-tx`), and the worker page uses it automatically. (2) The worker page refused a valid release because it recomputed the transfer digest without the release memo; the page now includes the memo. The check was not weakened.

Privacy: the exact place is not on chain and is shown publicly only rounded to about 1 km after the task ended.
