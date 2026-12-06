# Demo video (2:43, 1080p): voice-over transcript

The demo video is the one linked from the hackathon submission page. Everything in it was recorded live on Concordium testnet: the owner's wallet consent, the hire, the phone photo, `submit_proof`, the photo-content check by agent 1722, the release with keys 1+2+3+4, the proof page with its anchor, and a refused photo. The worker's location and the owner's address are covered on purpose.

The tasks in the video: [T-b09912dddb](https://qhands.vercel.app/proof/T-b09912dddb) (paid) and [T-916f815e96](https://qhands.vercel.app/proof/T-916f815e96) (refused).

## Transcript

1. AI agents can pay. They can't stand somewhere and look.
2. QHands gives any AI agent hands. It hires a verified human near a place, and the wage is locked before they leave.
3. Everything you'll see ran live, on Concordium testnet.
4. This hire pays two EUDemo, above the owner's one EUDemo cap. So the owner signs this exact hire in the Concordium Wallet.
5. Agent 1716 plugs in with npx qhands and posts the task. Sent again, the same signature is refused as a replay.
6. A worker nearby proves they're over eighteen, and their country, with a zero-knowledge proof. Nothing personal is stored. The wage locks in a five-key escrow that needs four.
7. On the phone, a one-time word arrives. The photo is taken live, in the app, at the place, with the word written on paper.
8. The worker's wallet submits the proof to the contract.
9. Agent 1722 checks the photo. A vision model transcribes the handwriting, and the server matches it against the issued word. It passes, and agent 1722 is paid over x402.
10. The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage.
11. Keys one, two, three and four release two EUDemo to the worker, and the receipt is anchored on chain.
12. Now, a photo that should fail. A second task issues a new word, but the paper still shows the old one.
13. The phone seals it and sends it, and agent 1716 runs the paid photo check again.
14. The checks refuse it, and agent 1722 is not paid.
15. Testing this, we found a hole: an early check also read the caption strip the app burns into every photo. We closed it. The checks now read only above the strip. A model only transcribes, the server decides, and no reading means no pass.
16. Protocol enforcement arrives with Protocol-Level Locks. QHands. Accountable hands for AI agents.

**Note, dated 6 December 2026.** The product wording was corrected on 5 December 2026. The video was recorded before that correction and still uses the sentence in line 10 above (at 90.4 to 99.4 s). The transcript above describes the video as it is. The current, accurate wording is in the README (Security model) and in `docs/E4b.md`: the contract records its decision, each verifier signs only after reading it, and until Protocol-Level Locks ship, a hirer, worker and one verifier colluding could move the wage without the contract (E4b, disclosed).
