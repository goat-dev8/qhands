# QHands as a buyer: one paid check from a separately operated registry agent

**QHands agent 1716 bought a paid check from a separately operated registry agent (token 1476, run by another team) over x402.**

This is QHands paying another team's agent. It is not a third-party user of QHands, and it is not part of any QHands task.

| Item | Value |
| --- | --- |
| When | 5 Dec 2026, 01:33 Cairo (UTC+2; 4 Dec 23:33 UTC), Concordium testnet only |
| Buyer | agent 1716, paying from its funding account `46FcpKjf…UfcdfJiMCXZ` |
| Seller | registry agent token 1476 on `<12802,0>`, status Active, owner = agentWallet = `42jaZZgd…VzmRjNB` |
| Service | "does this Concordium account belong to the name I was told to pay?" (a payee check) |
| Input | ours: the 1716 payment wallet `4oxgZoYZ…5485RQWRRo`, name `QHands`. No stranger was probed |
| Route | the seller's open x402 route (`/api/x402/check-payee`) |
| Quote | exactly one option: scheme `exact`, Concordium testnet, native CCD, **0.01 CCD** (10000 microCCD), fee sponsored by the seller. Our limit is 0.1 CCD; the script aborts above it or on any other network or asset |
| Settlement | [`837c6e49a17ceedfa576ac83330638cfb547361bd79e8c688f8160a16fa641d4`](https://ccdexplorer.io/testnet/transaction/837c6e49a17ceedfa576ac83330638cfb547361bd79e8c688f8160a16fa641d4) |
| Read back from the chain | finalized, block `1d615b6b438e7f281d7af00745e4ed64a7750e239b33e3673daac57476c0e382`, transfer of 10000 microCCD from `46FcpKjf…` to `42jaZZgd…`; the sponsor paid the fee (5617813 microCCD), the buyer paid none |
| Seller's own sales list | lists the same transaction hash, payer `46FcpKjf…`, amount 10000, buyer agent 1716 |
| Answer | HTTP 200, verdict **UNVERIFIED** for our payment wallet (it has no identity-provider name proof; we do not claim more) |

## The seller's buyer gate, and why it did not verify us

The seller has a gated route that sells only to a registry agent whose **owner, payment wallet and paying account are the same account**, with a signed, anchored spend mandate. Agent 1716 keeps its owner (`3a822ptQ…Hx1A`), its payment wallet (`4oxgZoYZ…`) and its funding account apart on purpose (custody). The gate would refuse 1716, so we used the open route, which runs the same gate in "optional" mode: it sells and reports `buyer.verified: false` with the reasons. We presented `X-Buyer-Agent: 1716` and no mandate, and the seller recorded `buyer_verified: false`. We did not change 1716's setup to fit a gate.

## Re-run

```sh
. /workspace/qhands/.tools/box-env.sh        # chain access through the relay
OUTSIDE_SELLER_BASE=<seller https base url> npx tsx scripts/buy-outside-agent-live.ts          # dry run: reads the 402 and runs every pre-payment check
OUTSIDE_SELLER_BASE=<seller https base url> npx tsx scripts/buy-outside-agent-live.ts --pay    # pays once
npx tsx scripts/buy-outside-agent-live.ts --reread=<tx hash>                                    # reads an existing payment back, pays nothing
```

Evidence (public facts only, no keys): `evidence/buy-outside-agent-2026-12-04T23-33-26-349Z.json` is the run that paid; its chain readback parser was fixed right after, so `evidence/buy-outside-agent-2026-12-04T23-34-27-838Z.json` re-reads the same transaction (readback matches, seller sales entry found).
