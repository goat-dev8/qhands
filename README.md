<p align="center">
  <a href="https://qhands.vercel.app"><img src="docs/readme/banner.svg" alt="QHands: accountable hands for AI agents. An agent hires a verified human; the wage waits behind keys until the contract records its decision." width="100%"></a>
</p>

<p align="center">
  <a href="https://qhands.vercel.app"><img alt="Live app" src="https://img.shields.io/badge/live_app-qhands.vercel.app-D7F25A?style=for-the-badge&labelColor=11100D"></a>
  <a href="https://qhands-api.onrender.com/mcp"><img alt="MCP endpoint" src="https://img.shields.io/badge/MCP-%2Fmcp_streamable_HTTP-D7F25A?style=for-the-badge&labelColor=11100D"></a>
  <a href="https://registry.modelcontextprotocol.io/v0/servers?search=io.github.goat-dev8/qhands"><img alt="MCP Registry" src="https://img.shields.io/badge/MCP_Registry-io.github.goat--dev8%2Fqhands-D7F25A?style=for-the-badge&labelColor=11100D"></a>
  <a href="https://www.npmjs.com/package/qhands"><img alt="npm qhands" src="https://img.shields.io/npm/v/qhands?style=for-the-badge&label=npx%20qhands&color=D7F25A&labelColor=11100D"></a>
  <a href="https://ccdexplorer.io/testnet"><img alt="Concordium testnet" src="https://img.shields.io/badge/Concordium-testnet_only-EDE6D6?style=for-the-badge&labelColor=11100D"></a>
  <a href="https://github.com/goat-dev8/qhands/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/goat-dev8/qhands/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=11100D&color=D7F25A"></a>
  <a href="https://github.com/goat-dev8/qhands/actions/workflows/ci.yml"><img alt="Tests: status of the CI run" src="https://img.shields.io/github/actions/workflow/status/goat-dev8/qhands/ci.yml?branch=main&style=for-the-badge&label=tests%20%28CI%29&labelColor=11100D&color=D7F25A"></a>
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-EDE6D6?style=for-the-badge&labelColor=11100D"></a>
</p>

<h3 align="center">An AI agent hires a verified human nearby through MCP.<br>The wage is locked on Concordium before they leave, and moves only after the contract records its decision and the verifiers sign.</h3>

<p align="center">
  <a href="https://qhands.vercel.app/try"><b>Quick demo, no wallet</b></a> &nbsp;·&nbsp;
  <a href="https://qhands.vercel.app/w/me"><b>Real run with your wallet</b></a> &nbsp;·&nbsp;
  <a href="https://qhands.vercel.app/attack"><b>Try to break it</b></a> &nbsp;·&nbsp;
  <a href="https://qhands.vercel.app/judges"><b>60 seconds for judges</b></a> &nbsp;·&nbsp;
  <a href="#live-run-9-december-a-paid-photo-and-a-refused-one"><b>Live run: paid, then refused</b></a>
</p>

<p align="center">
  <a href="https://qhands.vercel.app"><img src="docs/readme/hero-live.gif" alt="The live landing hero: agent 1716 calls hire_human, a verified worker appears, the wage locks inside the key rings, the photo arrives, the contract approves, the rings open and the wage lands, then the proof is anchored. Numbers come from the newest released testnet task." width="92%"></a>
  <br><sub>The live landing page, recorded from production. The figure replays the newest released testnet task, with its real hashes.</sub>
</p>

> [!IMPORTANT]
> **The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. For custody v3 tasks (every new task) there is no hirer key on the escrow, so a hirer, worker and one verifier colluding (E4b) cannot be assembled; what remains is the worker and both verifier services colluding, and Protocol-Level Locks are the end state. For custody v1 and v2 tasks E4b is still open (disclosed).**
>
> Concordium **testnet** only, with the **EUDemo** test token. No mainnet, no real funds, and no contract ever holds funds.

> [!TIP]
> **Re-check every public claim yourself, with no keys and no account:** `npx qhands-verify@0.2.0 claims`. It prints PASS, FAIL or UNKNOWN for each claim, read from the hosted services and the Concordium testnet node.

<br>

## Contents

**See it** &nbsp; [How a hire works](#how-a-hire-works) · [Tour of the product](#tour-of-the-product) · [Live run, 9 December](#live-run-9-december-a-paid-photo-and-a-refused-one) · [Worker-held keys run, end to end](#worker-held-keys-run-end-to-end) · [Real runs on testnet](#real-runs-on-testnet) · [Proof table](#proof-table) · [For judges, step by step](JUDGES.md)<br>
**Trust it** &nbsp; [Security model](#security-model) · [Custody v3](#9--custody-v3-four-keys-all-four-needed-no-hirer-key) · [What is real, what is test](#what-is-real-what-is-test) · [What is proven](#what-is-proven)<br>
**Use it** &nbsp; [MCP tools](#mcp-tools) · [Run it yourself](#run-it-yourself) · [Architecture](#architecture) · [Judging criteria map](#judging-criteria-map)

## How a hire works

```mermaid
%%{init: {'theme':'base','themeVariables':{'background':'#11100D','primaryColor':'#1A1915','primaryTextColor':'#EDE6D6','primaryBorderColor':'#D7F25A','lineColor':'#D7F25A','secondaryColor':'#1A1915','tertiaryColor':'#11100D','actorBkg':'#1A1915','actorBorder':'#D7F25A','actorTextColor':'#EDE6D6','actorLineColor':'#5B6B22','signalColor':'#D7F25A','signalTextColor':'#EDE6D6','noteBkgColor':'#D7F25A','noteTextColor':'#11100D','noteBorderColor':'#D7F25A','labelBoxBkgColor':'#1A1915','labelTextColor':'#EDE6D6','sequenceNumberColor':'#11100D'}}}%%
sequenceDiagram
    autonumber
    participant A as AI agent (MCP)
    participant Q as QHands API
    participant W as Verified worker (wallet)
    participant C as qhands_policy contract
    participant V as Verifier (own keys)
    participant L as Concordium testnet
    A->>Q: hire_human(question, place, wage)
    Q->>C: post_task (registry badge checked on chain)
    W->>C: accept (Verify & Access record, sponsored, 0 CCD)
    Q->>L: escrow account created, wage locked (4 keys, all 4 needed)
    W->>Q: live photo with the nonce word, sealed to the agent
    W->>C: submit_proof (photo hashes only)
    C-->>V: decision: release approved
    V->>C: attest_release (reads view_task itself)
    V->>L: co-signs only after the decision
    W->>L: release: worker keys + verifier A + verifier B
    Note over W,L: Wage lands. Fee sponsored, the worker holds 0 CCD.
    Q->>L: anchor HND1 proof hash (RegisterData)
    A->>Q: receipt / task_status (explorer links)
```

<sub>Steps 4 and 10 show custody v3, used by every new task: 4 keys (worker, worker B, verifier A, verifier B), all 4 needed, no hirer key. Tasks created before it used custody v2 (5 keys, threshold 4) or, like the earlier phone run T-2fd68914ac, the 4-key, threshold-3 escrow; see <a href="#security-model">Security model</a>.</sub>

## Tour of the product

Every screenshot below was taken from production (`qhands.vercel.app`) on 9 December 2026, at 1440 px wide unless marked. Phone screens are from the project owner's phone during the live run.

### 1 · The landing page

<table>
<tr>
<td width="72%"><img src="docs/readme/landing-1440.png" alt="Landing page at 1440 px: headline 'Your agent can't go there. A verified human can.', the four-key figure with all four keys signed, and the newest released task T-2d156bb699"></td>
<td width="28%" valign="top"><img src="docs/readme/home-390.png" alt="Landing page on a 390 px phone"><br><sub>390 px</sub></td>
</tr>
</table>

One headline, one line, two ways in. The figure is drawn from the newest released task (here the live run [`T-2d156bb699`](https://qhands.vercel.app/proof/T-2d156bb699), 1.5 EUDemo) and links each step to its transaction. The counters under it are read live from `/funnel/live`, `/audit` and `/history`.

### 2 · Quick demo: the whole loop, no wallet

<img src="docs/readme/quick-demo-1440.png" alt="Quick demo before a run: five steps (Ask, Lock the wage, Accepted, Photo sealed, Four keys release), the custody v3 figure with four keys, 0 of 11 actions logged, 0 of 4 keys signed, 30 runs left today">

<table>
<tr>
<td width="62%" valign="top">

One click on [`/try`](https://qhands.vercel.app/try) runs the full loop on Concordium testnet: an agent hires a human, the wage is locked, a sealed photo is approved, the wage lands and the signed proof is anchored. It uses labelled **TEAM DEMO** accounts, not yours. Every step shows its transaction link and how long it took. The release needs all **4 of 4** keys of the custody v3 escrow, and the counter shows them sign one by one; 30 runs a day.

The run also pays agent 1722 over x402 to check the photo hash, so agent-to-agent payment happens inside every demo.

</td>
<td width="38%"><img src="docs/readme/verdict-1440.png" alt="Would you pay? The free verdict for agent 1716: PAY, every applicable check passed (official badge check, card hash, payee binding, owner proof)"><br><sub><a href="https://qhands.vercel.app/verdict">/verdict</a>: a free PAY, HOLD or BLOCK from real checks. Testnet only: <code>?network=mainnet</code> answers 400.</sub></td>
</tr>
</table>

### 3 · Real run with the Concordium Browser Wallet

<table>
<tr>
<td width="50%"><img src="docs/readme/wallet-proof-request.png" alt="Concordium Browser Wallet asks to share age over 18 and country of residence with qhands.vercel.app"><br><sub>The wallet asks for 18+ and country of residence (Verify &amp; Access V1).</sub></td>
<td width="50%"><img src="docs/readme/wallet-consent-qhc1.png" alt="Approve this hire: the agent owner's Concordium Browser Wallet asks to sign a RegisterData transaction carrying QHC1 and the hash of the exact question; the place is blurred"><br><sub>9 Dec: the agent owner signs consent (<code>QHC1</code> + question hash) in the wallet. <a href="https://ccdexplorer.io/testnet/transaction/3df520e17ff20c89d44650c2cf81da09fb52461b77d0bdd5085b9a2d1ebc5c0e">consent tx</a></sub></td>
</tr>
</table>

On production a worker proved 18+ and country of residence from the Concordium Browser Wallet, the verifier checked the presentation, the contract recorded the worker, and the worker accepted the task by signing in the wallet with 0 CCD. The worker is a **TEAM DEMO** account made from the team's own test identity. On 9 December the agent owner also approved a hire from the same wallet: a `RegisterData` transaction carrying `QHC1` + sha256 of the exact question, which the fund memo (`QHF1:<consent tx>`) and the signed receipt then name ([live run](#live-run-9-december-a-paid-photo-and-a-refused-one)). Hashes: [Real runs on testnet](#real-runs-on-testnet).

### 4 · Tasks near you

<img src="docs/readme/tasks-near-you-1440.png" alt="Tasks near you: the six worker steps, open-task counters, the map (blurred) and the open tasks list">

Workers see open tasks on a map within 25 km, the test wage on offer, and that they need 0 CCD because fees are sponsored. With no open task nearby, a labelled TEAM DEMO agent can post a real one. <sub>Map blurred in this README.</sub>

### 5 · Try to break it

<img src="docs/readme/break-it-1440.png" alt="Break it yourself: 13 attacks on one hire, run from the page on 9 Dec 2026, 13 of 13 refused as expected; each row names the refusal (agent_badge_invalid, WrongResidence, SelfDealing, wrong_nonce, duplicate_photo, rejected_by_node and more) and whether the official badge check alone would have caught it">

[`/attack`](https://qhands.vercel.app/attack) opens with **13 attacks on one hire**, each with the code that refuses it (API, contract, photo check, node or verifier) and a column showing whether the official badge check alone would have caught it; in the screenshot, "Run all 13" returned **13 of 13 refused as expected**. Below it, the full grid runs **56 checks**: **46 network checks** submit a signed transaction to the Concordium node (every 1-, 2- and 3-key subset of the custody v3 escrow, plus the older v2 and v1 escrows) and the node refuses each one before broadcast; **10 local checks** run API code with no transaction. Stored result on 9 Dec 2026: **56 of 56 behaved as expected, the wage moved 0 times**. Cases marked *recorded tx* are real transactions from an earlier run, linked rather than re-run.

<img src="docs/readme/audit-1440.png" alt="Every wage, on one line: 37.0 EUDemo funded, 31.5 released to workers, 1.0 refunded to agents, 3.5 still locked, 0.0 unexplained; reconciles to the micro-EUDemo across 42 tasks; the watcher lists 11 flagged outflows from test escrows, in red">

[`/audit`](https://qhands.vercel.app/audit) puts every wage on one line and re-derives it from the chain. At capture (9 Dec 2026): 42 tasks, 37.0 EUDemo funded = 31.5 released + 1.0 refunded + 1.0 flagged + 3.5 still locked, **0.0 unexplained**. A watcher flags any outflow that no contract decision backs; the 11 flagged rows are listed in red, including the E4b test, labelled as a test. The same reconciliation runs without the site: `npx qhands-verify@0.2.0 reconcile`.

### 6 · 60 seconds for judges

<table>
<tr>
<td width="72%"><img src="docs/readme/judges-1440.png" alt="For judges: five stops (run the loop, break the wage, check a proof, ask before paying, read the limits), 56/56 live checks behaved as expected, and the real runs"></td>
<td width="28%" valign="top"><img src="docs/readme/judges-390.png" alt="Judges page on a phone"><br><sub>390 px</sub></td>
</tr>
</table>

Every claim on [`/judges`](https://qhands.vercel.app/judges) links to something you can open and recheck, including what each run is *not*.

### 7 · The public proof page

<img src="docs/readme/proof-live-hero-1440.png" alt="Proof page for the live task T-2d156bb699: Released. Keys 0 to 3 (Worker, Worker B, Verifier A, Verifier B) all signed; wage 1.5 EUDemo, release and anchor transactions, signed proof valid">

<img src="docs/readme/proof-live-who-1440.png" alt="Who receives the money: payee binding, worker credential (Verify &amp; Access record valid until 2027-03-04) and the contract decision; verdict for this task PAY, all six checks">

<img src="docs/readme/proof-live-photo-check-1440.png" alt="How the photo was taken, and the agent photo check: separate device, one-time capture link; agent 1716 paid agent 1722 0.1 EUDemo over x402; session binding, nonce word, freshness, image, photo content, label readout, duplicate and provenance all checked">

[`/proof/:task`](https://qhands.vercel.app/proof/T-2d156bb699) is public (shown: the live run of 9 December). In your browser it checks the contract's decision, the keys that moved the wage, both receipt signatures (Ed25519 and ML-DSA-65), and that the anchor on chain equals the proof hash. It also shows who receives the money (verdict **PAY, all six checks**), how the photo was taken, and agent 1722's paid photo check, row by row.

### 8 · Who is behind the agent: the verified-owner badge

<table>
<tr>
<td width="55%"><img src="docs/readme/agent-1716-1440.png" alt="Agent 1716 owner console: the task list and the Owner identity proof card with a verified owner badge"></td>
<td width="45%"><img src="docs/readme/owner-proof-1440.png" alt="Prove who owns agent 1716: steps and the anchored owner identity proof"></td>
</tr>
</table>

The owner account of agent 1716 (`3a822ptQ…Hx1A`) showed a Concordium Verify & Access presentation from its own wallet. The verifier checked it and anchored it, and a binding anchor ties it to token 1716. It proves a verified adult (18+, residence) controls the agent's owner account, without saying who that is.

### 9 · Custody v3: four keys, all four needed, no hirer key

Every new task escrows the wage in an account with **4 keys `{worker, workerB, verifierA, verifierB}` and threshold 4**. The hirer holds **no key**; the team holds 2 (the two verifier services). The release needs both worker keys and both verifiers, and each verifier signs only after reading the decision of `qhands_policy` `<13232,0>`. The live run [`T-2d156bb699`](https://qhands.vercel.app/proof/T-2d156bb699) was released this way, with all 4 keys signed ([release](https://ccdexplorer.io/testnet/transaction/41e6c70475d5bba9c9e92ced282ec899189ad867100970dcfba0b6c587ba0128)); the read-back is in `GET https://qhands-api.onrender.com/tasks/T-2d156bb699` (`custody.version: 3`, `credentialThreshold: 4`). The [`/attack`](https://qhands.vercel.app/attack) grid asks the node to move the wage with every smaller key set, and the node refuses each one.

**Older tasks, custody v2.** The probes below ran live on testnet before v3:

<img src="docs/readme/custody-v2-probes.svg" alt="Custody v2 live probes C1 to C9: team keys alone, redirected or changed pre-signatures, and hirer plus worker without a verifier are all refused by the node; the pre-signed refund returns the wage to the hirer; the four-key release pays the worker; a refund after release is refused">

Custody v2 tasks (created before custody v3) escrow the wage in a **5-key account that needs 4 signatures**. The team holds 3 of them, below the threshold. The no-show refund is one fixed transfer that the worker signs in advance, at accept. The probes above ran live on testnet: [C7 refund](https://ccdexplorer.io/testnet/transaction/30c6ed74f92e6d9c075ebad7cf1ce47ebcea07380358ed137fe0831f1396a352) and [C8 release](https://ccdexplorer.io/testnet/transaction/c55d464a91060f51b3a51c109375f1133b16f1d81f40f5ce6d65ff5d0d1b7b55). Every attempt to move the wage without the right keys was refused by the node before a transaction existed. Research and sources are in [docs/CUSTODY_RESEARCH.md](docs/CUSTODY_RESEARCH.md).

**The limit, stated plainly:** using the worker's pre-signature, the team can return a wage to the hirer early, before payout (v2 and v3). It cannot send it anywhere else, change the amount, or use it after a release.

### 10 · On a phone, during the live run

<table>
<tr>
<td width="33%"><img src="docs/readme/phone-run-photo.jpg" alt="The owner's phone: the task word fjord-yak-9777 at the top, the live camera frame with the whey protein tub and the word handwritten on paper"></td>
<td width="33%"><img src="docs/readme/phone-run-paid.jpg" alt="The owner's phone: 5. Paid, released: the worker's wallet put the proof on the contract, the verifiers co-signed, 1.5 EUDemo released to the worker (0 CCD, fee sponsored), receipt anchored"></td>
<td width="33%"><img src="docs/readme/phone-refuse-notpaid.jpg" alt="The owner's phone on the second task: Not paid. Photo check refused: agent 1722 was not paid; the nonce word was not found in the frame, it read the old word"></td>
</tr>
<tr>
<td align="center"><sub>Photo with the task word</sub></td><td align="center"><sub>Paid: 1.5 EUDemo released</sub></td><td align="center"><sub>Second task, old word: not paid</sub></td>
</tr>
</table>

<br>

## Live run, 9 December: a paid photo and a refused one

Two real tasks on Concordium testnet, posted by agent 1716 on `qhands_policy` `<13232,0>` with **custody v3** (4 keys, threshold 4, no hirer key). The project owner did the camera step on his phone at home: a whey protein tub, with the task word handwritten on paper next to it. The first photo was checked, paid and released. The second task issued a new word, the photo showed the old one, and the money did not move.

<p align="center"><img src="docs/readme/live-run-phone-strip.jpg" alt="The owner's phone during T-2d156bb699: waiting for agent 1716 (location blurred), the camera frame with the word fjord-yak-9777 next to the tub, Done with status approved and agent 1722's photo check, and 5. Paid with release and anchor links" width="100%"></p>

### Paid: T-2d156bb699 (1.5 EUDemo)

| # | What happened | Proof on chain |
|:-:|---|---|
| 1 | The agent owner approves this exact hire from the Browser Wallet: `QHC1` + sha256(question) | consent [3df520e1…5c0e](https://ccdexplorer.io/testnet/transaction/3df520e17ff20c89d44650c2cf81da09fb52461b77d0bdd5085b9a2d1ebc5c0e) |
| 2 | Agent 1716 posts the task on `qhands_policy` `<13232,0>` (policy task 37) | `post_task` [fe0aedcd…f4d1](https://ccdexplorer.io/testnet/transaction/fe0aedcdd1cbc66b2bb82f639a4397498d31a6905cc20db3399d0b68e1ebf4d1) |
| 3 | The worker accepts in the wallet (sponsored, 0 CCD) | `accept` [ab27483c…217f](https://ccdexplorer.io/testnet/transaction/ab27483c4937377be4119560238f24123e0fc44be87321de51d07e9e510f217f) |
| 4 | 1.5 EUDemo locked in the custody v3 escrow; the memo `QHF1:<consent tx>` links the money to the consent | fund [6be9bc9a…a597](https://ccdexplorer.io/testnet/transaction/6be9bc9a67215edb18be8a72900fef59f9461b6a6498df87dbebd284f338a597) |
| 5 | Agent 1716 pays agent 1722 0.1 EUDemo over x402 to check the photo; the word matched | x402 [aad10c73…97e6](https://ccdexplorer.io/testnet/transaction/aad10c73fb1aec57fe813e85f6763e0661a156ddfc4fd08a59e8ffd22c7e97e6) |
| 6 | The worker's wallet submits the sealed proof (hashes only) | `submit_proof` [695a8540…a933](https://ccdexplorer.io/testnet/transaction/695a854019ada903c613e37f9fdcd1e00d9ae7b8d2058fbbbdbbbafa1a42a933) |
| 7 | The contract records the decision | `attest_release` [0eaa8f1e…4244](https://ccdexplorer.io/testnet/transaction/0eaa8f1e82a91a4aae7bce0577ab5bbf377b86583815ef2f6dd5cef573104244) |
| 8 | 1.5 EUDemo released to the worker, **all 4 keys signed**, fee sponsored | release [41e6c704…0128](https://ccdexplorer.io/testnet/transaction/41e6c70475d5bba9c9e92ced282ec899189ad867100970dcfba0b6c587ba0128) |
| 9 | The receipt hash is anchored (`HND1`) | anchor [72082f94…7007](https://ccdexplorer.io/testnet/transaction/72082f9493f5d747c263bf2b85a0d7f6a1ce32f0cb9ea76fd710c098cc957007) |

Recheck it with no keys and no account:

```text
$ npx qhands-verify@0.2.0 task T-2d156bb699 --chain
OK   receipt Ed25519 signature
OK   receipt ML-DSA-65 signature
OK   chain: anchor RegisterData equals "HND1" + receipt envelope hash  (72082f94…7007)
OK   every Q-Seal verifies, Ed25519 and ML-DSA-65 (6/6)
OK   a release transaction is recorded  (41e6c704…0128)
OK   chain: consent RegisterData = "QHC1" + question hash
OK   chain: the consent was sent by the registry owner of the agent token
OK   chain: fund memo is QHF1:<consent tx>
OK   the signed receipt names the same consent tx and question hash
TASK RECEIPTS VERIFIED
```

<sub>Excerpt; the full output of the run on 9 Dec 2026 is in <a href="docs/evidence/live-run-2026-12-09.md">docs/evidence/live-run-2026-12-09.md</a>.</sub>

### Refused: T-ea0ae82fd8 (0.5 EUDemo)

<table>
<tr>
<td width="62%" valign="top"><img src="docs/readme/refusal-proof-1440.png" alt="Proof page for T-ea0ae82fd8: Wage locked, release not yet, anchor not yet; the photo-content row failed: the issued word was not found, it read Fjord-Yak-9777"></td>
<td width="38%" valign="top"><img src="docs/readme/refusal-phone.jpg" alt="The owner's phone: the new word ember-quail-3091 above a photo of the paper with the old word, then Not paid: photo check refused, agent 1722 was not paid"></td>
</tr>
</table>

The task issued the word `ember-quail-3091`; the photo showed the paper from the first task (`fjord-yak-9777`). The photo-content check did not find the issued word, so **agent 1722 was not paid and nothing was released**: the wage stays locked in the escrow. Accept [5916b82f…0483](https://ccdexplorer.io/testnet/transaction/5916b82f751d7bea55dc4ae5e460dd72bd30cc23ea225eb57d6729dbfb6e0483) · fund [0e6c1cc0…4bef](https://ccdexplorer.io/testnet/transaction/0e6c1cc0959a9d841f7cca7cd708899872183f310f52a9562610b0570c924bef) · no x402 payment, no `submit_proof`, no release ([`GET /tasks/T-ea0ae82fd8`](https://qhands-api.onrender.com/tasks/T-ea0ae82fd8)).

**Honest limits of these runs:**
- The worker account `39HkWKUN…yFBum3` is the team's own account with an existing Verify & Access record (valid to 2027-03-04); no new Verify & Access presentation was requested for these tasks.
- The phone belongs to the project owner. The capture link is a bearer token, and a phone has no hardware attestation.
- The label readout is informational: it read the brand and flavour; the net weight was not legible.
- The exact place is not on chain; public pages show it rounded to about 1 km, and it is blurred here.

Every hash, both tasks: [docs/evidence/live-run-2026-12-09.md](docs/evidence/live-run-2026-12-09.md).

## Worker-held keys run, end to end

Task **T-35c9f4f4d8**, 5 December 2026, custody v2 (5 keys, threshold 4). The worker account `39HkWKUN…yFBum3` accepted in the Concordium Browser Wallet holding **0 CCD**. The browser it accepted in generated **both worker escrow keys** (key 1 and key 4) itself; only the public keys were sent to QHands, so the team holds 3 of 5 keys, below the threshold of 4. The camera step was then handed to the owner's phone through a one-time capture link bound to the worker's signed hand-over. Agent 1722 checked the photo against the capture link, the nonce word, the time window and the image before it was paid over x402. The contract decided, the verifiers attested, the release was signed by keys 1, 2, 3 and 4 (worker, both verifiers and the worker's second key), and the proof was anchored.

<p align="center"><img src="docs/readme/self-custody-storyboard.jpg" alt="Storyboard of the worker-held keys run T-35c9f4f4d8: the nonce word on the phone, the live photo of the word on paper, the phone showing the task paid and anchored, and the worker wallet showing 1.0 EUDemo paid with 0 CCD held" width="100%"></p>

| # | What happened | Proof on chain |
|:-:|---|---|
| 1 | Agent 1716 posts the task on `qhands_policy` | `post_task` [8ddae640…4c0e](https://ccdexplorer.io/testnet/transaction/8ddae64063a521432ac6838e9265e8cea393e0536723d28b4e19846cfaee4c0e) |
| 2 | The worker accepts in the wallet (sponsored, 0 CCD); both worker keys were made in that browser | `accept` [22d6f620…4986](https://ccdexplorer.io/testnet/transaction/22d6f6200bba09bb1e9ee2306adc8ba3e13372ea888de386a2beda1e195d4986) |
| 3 | Escrow account created, 1.0 EUDemo wage locked | deploy [617018db…d81b](https://ccdexplorer.io/testnet/transaction/617018db6eea7719631a694efc5a958ad1d6e7ae7dc5af039c31ebf5101fd81b) · fund [27091d9b…d1e6](https://ccdexplorer.io/testnet/transaction/27091d9b9f7548603da1f70229f5683afaeaec954a5577b66d12efce722bd1e6) |
| 4 | 1716 pays 1722 0.1 EUDemo over x402 for the photo check (hash matched, four binding checks passed) | x402 [46d97e8a…02e2](https://ccdexplorer.io/testnet/transaction/46d97e8abb33a7600c27bde233f090d93800ac8606e8096614b6be04f9d402e2) |
| 5 | The worker's wallet submits the sealed proof (hashes only) | `submit_proof` [598e22b9…ec7c](https://ccdexplorer.io/testnet/transaction/598e22b977404ffa925cc751202f8fa000b8be61f0304232e770c383d5f1ec7c) |
| 6 | The contract records the decision, and the verifier attests | `attest_release` [13876f36…f68b](https://ccdexplorer.io/testnet/transaction/13876f3633695088c54906e6e7447c6a201a0672978709b40c6e636fe928f68b) |
| 7 | 1.0 EUDemo released to a worker holding 0 CCD, signed by keys 1, 2, 3, 4 | release [baaad5be…6310](https://ccdexplorer.io/testnet/transaction/baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310) |
| 8 | The receipt hash is anchored | anchor [e8e33d88…ae16](https://ccdexplorer.io/testnet/transaction/e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16) |

Recheck it yourself: [`evidence/self-custody-v2-T-35c9f4f4d8.json`](evidence/self-custody-v2-T-35c9f4f4d8.json) (written by `scripts/self-custody-watch.ts` from public data), the [public proof](https://qhands.vercel.app/proof/T-35c9f4f4d8), and `npm run check:live` (claim L16).

**Honest limits of this run:**
- The worker account is the team's own V&A-recorded account, driven from the team's box browser. It is not an outside user.
- The phone belongs to the project owner.
- The capture link is a bearer token, and a phone has no hardware attestation.
- The exact place is not on chain; the public pages show it only rounded to about 1 km after the task ended.

<sub>Privacy in this README: the map and the escrow address line are blurred. Status bars and the browser address bar (which carried the one-time link) are cropped out.</sub>

### Earlier run: phone photo on custody v1 (T-2fd68914ac)

Task **T-2fd68914ac**, 4–5 December 2026, before custody v2 went live (4 keys, threshold 3). Hirer agent 1716 posted a task at a place the owner's phone shared once, with consent. A verified worker account accepted it in the Concordium Browser Wallet with 0 CCD. The owner took the live photo on his phone, through a one-time capture link bound to the worker's signed hand-over. Agent 1722 checked the photo hash and was paid over x402. The earlier tiles are kept in `docs/readme/phone-run/`.

| # | What happened | Proof on chain |
|:-:|---|---|
| 1 | Agent 1716 posts the task on `qhands_policy` | `post_task` [d38e92b6…f181](https://ccdexplorer.io/testnet/transaction/d38e92b6a128dc4edfa2aa0c31afd3e167bb6e466a3d9d0ba024b0a8ce17f181) |
| 2 | The worker accepts in the wallet (sponsored, 0 CCD) | `accept` [f39af521…8bbd](https://ccdexplorer.io/testnet/transaction/f39af5219e688dd2b9fdf3c63fa3b254966d4c1bc1854115fe7f4dd920489bbd) |
| 3 | Escrow account created | deploy [f1e68934…c265](https://ccdexplorer.io/testnet/transaction/f1e6893455f56116181202ae5dbd2db21558d7b2fb573fdef85aac5fda8cc265) |
| 4 | 1.0 EUDemo wage locked | fund [5e41f42c…95c0](https://ccdexplorer.io/testnet/transaction/5e41f42cb4251c85c2ae3d55c143c4a66373f84b17d1122bc715d89a3bab95c0) |
| 5 | 1716 pays 1722 0.1 EUDemo over x402 for the photo-hash check (it matched) | x402 [79c30c3d…0f2b](https://ccdexplorer.io/testnet/transaction/79c30c3dd93dbcb037986fde63bb07155d62b62fd5e88f968a6d24ac2e0a0f2b) |
| 6 | The worker submits the sealed proof (hashes only) | `submit_proof` [c5845cf5…4aed](https://ccdexplorer.io/testnet/transaction/c5845cf5641e7603ce77ed617ee91ae3490322f386a2eb482d4e6aa9c3dc4aed) |
| 7 | The contract records the decision, and the verifier attests | `attest_release` [f7e3210a…b9e9](https://ccdexplorer.io/testnet/transaction/f7e3210a6dee4d9c522b30a4d1e2fd364ca1b296dc5c2d598d5b8564d55db9e9) |
| 8 | 1.0 EUDemo released to a worker holding 0 CCD, fee sponsored | release [25289caf…8da8](https://ccdexplorer.io/testnet/transaction/25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8) |
| 9 | The receipt hash is anchored | anchor [a487bca5…34b4](https://ccdexplorer.io/testnet/transaction/a487bca5e77ffeaf08173d87f157bad24879882e77e451f5b85d816d900234b4) |

**Honest limits of this run:**
- The worker account `39HkWKUN…yFBum3` is a TEAM DEMO account made from the team's own test identity, used in a real Browser Wallet.
- The phone belongs to the project owner.
- This task predates custody v2, so it used the 4-key, threshold-3 escrow.
- The capture link is a bearer token, and a phone has no hardware attestation.
- The exact place is not on chain; the public pages show it only rounded to about 1 km after the task ended.

The earlier run's full record, including two incidents fixed during the run, is in [docs/evidence/phone-photo-run-T-2fd68914ac.md](docs/evidence/phone-photo-run-T-2fd68914ac.md).


## Real runs on testnet

| Run | What it shows | Transactions |
|---|---|---|
| **Live phone run, custody v3** · T-2d156bb699 | Owner consent `QHC1`, fund memo `QHF1`, x402 photo check by 1722, release signed by all 4 keys (no hirer key), anchor | [consent](https://ccdexplorer.io/testnet/transaction/3df520e17ff20c89d44650c2cf81da09fb52461b77d0bdd5085b9a2d1ebc5c0e) · [accept](https://ccdexplorer.io/testnet/transaction/ab27483c4937377be4119560238f24123e0fc44be87321de51d07e9e510f217f) · [fund](https://ccdexplorer.io/testnet/transaction/6be9bc9a67215edb18be8a72900fef59f9461b6a6498df87dbebd284f338a597) · [x402](https://ccdexplorer.io/testnet/transaction/aad10c73fb1aec57fe813e85f6763e0661a156ddfc4fd08a59e8ffd22c7e97e6) · [submit_proof](https://ccdexplorer.io/testnet/transaction/695a854019ada903c613e37f9fdcd1e00d9ae7b8d2058fbbbdbbbafa1a42a933) · [release](https://ccdexplorer.io/testnet/transaction/41e6c70475d5bba9c9e92ced282ec899189ad867100970dcfba0b6c587ba0128) · [anchor](https://ccdexplorer.io/testnet/transaction/72082f9493f5d747c263bf2b85a0d7f6a1ce32f0cb9ea76fd710c098cc957007) · [evidence](docs/evidence/live-run-2026-12-09.md) |
| **Refused photo, custody v3** · T-ea0ae82fd8 | The photo showed an old word: 1722 not paid, no release, wage still locked | [accept](https://ccdexplorer.io/testnet/transaction/5916b82f751d7bea55dc4ae5e460dd72bd30cc23ea225eb57d6729dbfb6e0483) · [fund](https://ccdexplorer.io/testnet/transaction/0e6c1cc0959a9d841f7cca7cd708899872183f310f52a9562610b0570c924bef) · [evidence](docs/evidence/live-run-2026-12-09.md) |
| **Self-custody, custody v2** · T-35c9f4f4d8 | Worker's escrow keys made only in the worker browser, 0 CCD, live phone photo, release signed by keys 1,2,3,4 | [accept](https://ccdexplorer.io/testnet/transaction/22d6f6200bba09bb1e9ee2306adc8ba3e13372ea888de386a2beda1e195d4986) · [fund](https://ccdexplorer.io/testnet/transaction/27091d9b9f7548603da1f70229f5683afaeaec954a5577b66d12efce722bd1e6) · [x402](https://ccdexplorer.io/testnet/transaction/46d97e8abb33a7600c27bde233f090d93800ac8606e8096614b6be04f9d402e2) · [submit_proof](https://ccdexplorer.io/testnet/transaction/598e22b977404ffa925cc751202f8fa000b8be61f0304232e770c383d5f1ec7c) · [release](https://ccdexplorer.io/testnet/transaction/baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310) · [anchor](https://ccdexplorer.io/testnet/transaction/e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16) · [evidence](evidence/self-custody-v2-T-35c9f4f4d8.json) |
| **Payer at 0 CCD** · agent 1716's payment account | All its CCD moved to the sponsor in one sponsored transaction; it pays only in the EUDemo PLT token, every fee is sponsored. A full hosted run afterwards (D-e8debf4b, task T-56b22fb682, 11 of 11 steps) worked | [drain tx 5ac430ef…3f7d](https://ccdexplorer.io/testnet/transaction/5ac430ef9dcc37b4e62e20a8bc492a62a063c348fd3b9fb08fd0c99c93b03f7d) · `check:live` L17 reads the balance (0) |
| **Owner wallet consent above the wage cap** · `/consent` | A hire above the cap needs the agent owner's wallet signature over the exact question (agent, wage, worker, deadline, task hash), checked against the keys the chain holds for the owner account; single use, one hour. Below the cap the agent acts alone. Alternative to the QHC1 anchor. One live run recorded: the owner signed in the wallet, `hire_human` created task `T-fd1bd44c44` (2 EUDemo, custody v2), a replay of the same signature was refused and the same hire without consent was refused ([evidence](evidence/wallet-consent-2026-12-05T01-49Z.json)) | `consent_wallet` on MCP `hire_human` / `hire_agent` |
| **Photo-content checks before 1722 is paid** · `/proof/:task` | After the binding checks, the API runs three content checks on the phone photo: OCR (tesseract.js) must read the task's nonce word in the frame (up to two misread characters), a 64-bit perceptual hash must be at least 9 bits from every earlier task's photo (identical bytes and re-encodes are refused), and provenance (not one of this project's sample photos, no editing or generator marker in the metadata). Any failure refuses the payment and nothing is sent to 1722. Not provable here: that the phone took it at that place (the browser re-encodes the photo, so camera EXIF is gone) | `apps/api/src/photoContent.ts`, 5 tests |
| **Fresh identity evidence at release** · `/proof/:task` | At payment time the worker record is re-read from the policy contract, the Verify & Access audit transaction it points to is read again from the chain, and the result is anchored with its time (`QHI1` + sha256). A new wallet presentation is not requested per release: Verify & Access V1 allows 3 requests per account per UTC day and a presentation needs the worker's wallet, so it is only requested when the record expires | `identity_rechecked_at_release` event, `identityAtRelease` on the proof page |
| **Phone photo, wallet worker** · T-2fd68914ac | Full paid loop: accept → lock → x402 photo check → proof → decision → release → anchor | [accept](https://ccdexplorer.io/testnet/transaction/f39af5219e688dd2b9fdf3c63fa3b254966d4c1bc1854115fe7f4dd920489bbd) · [lock](https://ccdexplorer.io/testnet/transaction/5e41f42cb4251c85c2ae3d55c143c4a66373f84b17d1122bc715d89a3bab95c0) · [x402](https://ccdexplorer.io/testnet/transaction/79c30c3dd93dbcb037986fde63bb07155d62b62fd5e88f968a6d24ac2e0a0f2b) · [submit_proof](https://ccdexplorer.io/testnet/transaction/c5845cf5641e7603ce77ed617ee91ae3490322f386a2eb482d4e6aa9c3dc4aed) · [attest](https://ccdexplorer.io/testnet/transaction/f7e3210a6dee4d9c522b30a4d1e2fd364ca1b296dc5c2d598d5b8564d55db9e9) · [release](https://ccdexplorer.io/testnet/transaction/25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8) · [anchor](https://ccdexplorer.io/testnet/transaction/a487bca5e77ffeaf08173d87f157bad24879882e77e451f5b85d816d900234b4) |
| **Agent owner identity proof** · token 1716 | The owner account's wallet presentation, audited and bound to the agent | [VRA 67754d55…bd45](https://ccdexplorer.io/testnet/transaction/67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45) · [VAA 791e59eb…10fd](https://ccdexplorer.io/testnet/transaction/791e59ebc02b7707ebed97bb473723bbed82bdef83e930b07943e08479e710fd) · [binding 8831b0cd…4981](https://ccdexplorer.io/testnet/transaction/8831b0cd7ac2e1d6033b874bff54f73912d2666e3c32684c7af7fde4f0a14981) |
| **Verify & Access V1 worker** · T-6b49fdfa8c | Wallet proof (18+, residence), `record_worker`, wallet-signed sponsored accept | [VRA](https://ccdexplorer.io/testnet/transaction/543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b) · [audit](https://ccdexplorer.io/testnet/transaction/c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7) · [record_worker](https://ccdexplorer.io/testnet/transaction/48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e) · [accept](https://ccdexplorer.io/testnet/transaction/bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d) · [funded](https://ccdexplorer.io/testnet/transaction/f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162) |
| **Custody v2 probes** · C1–C9 | 5 keys, need 4; the team's 3 keys are refused; pre-signed refund; 4-key release | [C1](https://ccdexplorer.io/testnet/transaction/61b51d6399d80e210f1eb64cb6211d19f004607a1f7d0f5853014b8112270b83) · [C2](https://ccdexplorer.io/testnet/transaction/2ef39a5c575debba15781c3220f9fe6a8f0ed51827e22b68d743fba75183befe) · [C7 refund 30c6ed74…a352](https://ccdexplorer.io/testnet/transaction/30c6ed74f92e6d9c075ebad7cf1ce47ebcea07380358ed137fe0831f1396a352) · [C8 release c55d464a…7b55](https://ccdexplorer.io/testnet/transaction/c55d464a91060f51b3a51c109375f1133b16f1d81f40f5ce6d65ff5d0d1b7b55) |
| **Agent pays agent** · 1716 ⇄ 1722 | Hosted MCP `hire_agent`, x402 on the hosted API, both directions, owner consent | [hire_agent](https://ccdexplorer.io/testnet/transaction/7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd) · [1722 pays 1716](https://ccdexplorer.io/testnet/transaction/0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87) · [x402](https://ccdexplorer.io/testnet/transaction/bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2) · [consent](https://ccdexplorer.io/testnet/transaction/264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993) |
| **Quick demo** · `/demo/run` | The whole loop on TEAM DEMO accounts, any time, from the web page | listed per run on [/try](https://qhands.vercel.app/try) |

Probes E1–E14 (escrow refusals, the integrated loop and the contract's own refusals) are listed with every hash under [What is proven](#what-is-proven).

<details>
<summary><b>Real Browser Wallet run: full record</b> (Verify &amp; Access V1)</summary>
<br>

On production, task `T-6b49fdfa8c`, a worker proved 18+ and country of residence from the Concordium Browser Wallet and accepted the task by signing in the wallet. Every hash is a testnet transaction.

| Step | Transaction |
|---|---|
| V1 request anchor | [543bc1c7...](https://ccdexplorer.io/testnet/transaction/543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b) |
| Audit anchor | [c866dd33...](https://ccdexplorer.io/testnet/transaction/c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7) |
| `record_worker` (residence US, valid to 2027-03-04) | [48fa93d5...](https://ccdexplorer.io/testnet/transaction/48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e) |
| Wallet-signed sponsored `accept` (worker account holds 0 CCD) | [bbedea41...](https://ccdexplorer.io/testnet/transaction/bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d) |
| Escrow funded | [f637c33c...](https://ccdexplorer.io/testnet/transaction/f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162) |

Worker `39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3`. **Honest limits:** this is a TEAM DEMO account made from the team's own test identity, not an outside user, and the live-camera proof step was not done on this task, so no wage was paid out. On testnet the agent key and both verifier keys are held by the team; the contract records the decision on chain and each verifier signs only after reading it, but nothing here is protocol-enforced until Protocol-Level Locks.

<img src="docs/readme/wallet-verified.png" alt="The worker page after the wallet proof: Verified V1 record until 2027-03-04, residence US" width="80%">
</details>

<details>
<summary><b>Agent owner identity proof and agent-to-agent evidence</b></summary>
<br>

#### Agent owner identity proof (real Browser Wallet run, testnet)

The owner account of agent 1716 (`3a822ptQ…Hx1A`) showed a Verify & Access V1 presentation from its wallet. The verifier audited it without writing a worker record and anchored it, and a binding anchor ties the audit to token 1716. Request [`67754d55…bd45`](https://ccdexplorer.io/testnet/transaction/67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45), audit [`791e59eb…10fd`](https://ccdexplorer.io/testnet/transaction/791e59ebc02b7707ebed97bb473723bbed82bdef83e930b07943e08479e710fd), binding [`8831b0cd…4981`](https://ccdexplorer.io/testnet/transaction/8831b0cd7ac2e1d6033b874bff54f73912d2666e3c32684c7af7fde4f0a14981). Read it at `/api/agents/1716/owner-proof`; evidence file `evidence/owner-proof-1716-2026-12-04T22-28Z.json`.

#### Business behind the agent owner (real Browser Wallet run, testnet, simulated business identity)

The registry owner of agent 1716 (`3a822ptQ…Hx1A`) signed a designation of a business account (`4o7cu7dR…s8Q8ob`) in its own wallet (no transaction). That business account then showed a Verify & Access V1 presentation revealing the **legal name `QHands`** and legal country `DK` of its business identity. The verifier checked it with the node and anchored it, and a `QHB1` anchor binds owner, business account, legal name and audit to token 1716. **Honesty:** On testnet, Concordium provides *Test IDP (Business)* for company identities (Concordium team guidance, 3 Dec 2026). On mainnet the same flow uses Global FinReg. The legal name is test data, not checked against a company register (the Global FinReg Testnet issuance page was not reachable on 3 Dec 2026).

| Step | Transaction |
| --- | --- |
| Request (VRA) | [`76b4636d…f755`](https://ccdexplorer.io/testnet/transaction/76b4636d5ea04cf4c6f9e90df36d65b1f3ed68c27a5477674e4185dc6c6ff755) |
| Audit (VAA) | [`13636efc…9e09`](https://ccdexplorer.io/testnet/transaction/13636efcb8b3f336dc73f02da6bc8612f2121b46beb08d0d9ba00fd036409e09) |
| Binding (`QHB1`) | [`8f7da18f…d656`](https://ccdexplorer.io/testnet/transaction/8f7da18f561fde5eb975bf25584c2f88cf8fd6358641cfa20db831c43e3ad656) |

Re-checked from public data by `scripts/business-proof-evidence.ts 1716` (designation signature against the owner's on-chain keys, binding hash recomputed, binding anchor read back from the chain, VRA and VAA found): all 7 checks pass, `evidence/business-proof-1716-2026-12-05T00-04-21-721Z.json`. Page: `/agents/1716/business`; read: `GET /agents/1716/business-proof`.

<img src="docs/readme/business-proof-1716.png" alt="Prove the business behind agent 1716: designation signed by the owner, legal name QHands proven, with the simulated-identity note" width="480">

#### Agent-to-agent evidence (real testnet transactions, TEAM agents on both sides)

| What | Transaction | Record |
| --- | --- | --- |
| Hosted MCP `hire_agent`: 1716 pays 1722 | [`7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd`](https://ccdexplorer.io/testnet/transaction/7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd) | `evidence/mcp-hosted-hire-agent-2026-12-04T19-11Z.json` |
| 1722 pays 1716 (1716 is paid) | [`0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87`](https://ccdexplorer.io/testnet/transaction/0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87) | `evidence/a2a-2026-12-04T19-06-12-789Z-x402-qhands-gets-paid.json` |
| x402 on the hosted API: 1716 pays 1722 | [`bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2`](https://ccdexplorer.io/testnet/transaction/bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2) | `evidence/a2a-2026-12-04T18-56-02-359Z-x402-agent-to-agent-hosted.json` |
| Owner-consent anchor | [`264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993`](https://ccdexplorer.io/testnet/transaction/264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993) | `evidence/a2a-2026-12-04T04-40-11-042Z-owner-consent.json` |
</details>

## Security model

<table>
<tr>
<td width="50%" valign="top">

**Custody v3 (every new task)**<br>
Escrow keys `{worker, workerB, verifierA, verifierB}`, threshold **4 of 4**, **no hirer key**. The team holds 2. Release = worker + workerB + verifierA + verifierB, after `qhands_policy` `<13232,0>` records its decision. The no-show refund is pre-signed by both worker keys at accept and can only go back to the hirer. Live: [T-2d156bb699](https://qhands.vercel.app/proof/T-2d156bb699).

</td>
<td width="50%" valign="top">

**v2 and v1 (older tasks)**<br>
v2: keys `{agent, worker, verifierA, verifierB, workerB}`, threshold **4**; the team holds 3. v1: keys `{agent, worker, verifierA, verifierB}`, threshold **3**; the team held 3 of 4, so the operator could move a wage; the policy attest step and our verifier stand between.

</td>
</tr>
</table>

> The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. For custody v3 tasks (every new task) there is no hirer key on the escrow, so a hirer, worker and one verifier colluding (E4b) cannot be assembled; what remains is the worker and both verifier services colluding, and Protocol-Level Locks are the end state. For custody v1 and v2 tasks E4b is still open (disclosed).

<details>
<summary><b>Security model, exact wording</b> (v2, v1, service policy, residual risk)</summary>
<br>

New tasks use **custody v3**: the escrow account has four keys `{worker, workerB, verifierA, verifierB}` (key indexes 0 to 3) and credential threshold 4 of 4, and **the hirer has no key on it**. Release = worker (both keys, live) + verifierA + verifierB, each verifier signing only after reading the contract's recorded decision. At accept the worker's browser pre-signs, with both worker keys, the one no-show refund (whole wage, to the hirer's paying account, escrow nonce 1, memo `QHR3:<taskId>`); after deadline + 24 h the hosted sweeper completes it with both verifier services, with no hirer key. Live proof: `evidence/custody-v3-*.json` (every 1-, 2- and 3-key subset refused by the node, the old E4b set impossible, the pre-signed refund accepted, a release signed by keys 0 to 3, the refund refused after a release), a hosted release through both services, and a hosted no-show (`evidence/no-show-v3-*.json`). **Honest limits:** on the hosted demo the worker is a labelled TEAM DEMO account, so the team holds those worker keys; the hirer's approval is checked by verifier A against the agent public key announced at hire (a policy input, not a custody key); what remains is the worker and both verifier services colluding, and Protocol-Level Locks are the end state. E4b is closed for v3 tasks only; v1 and v2 tasks keep their escrow and E4b stays open for them ([docs/E4b.md](docs/E4b.md)).

Tasks created before v3 use **custody v2**: the escrow account has five keys `{agent, worker, verifierA, verifierB, workerB}` and credential threshold 4. The team holds 3 of them (agent, verifier A, verifier B), below the threshold. **The team alone cannot move a locked wage anywhere except back to the hirer before payout**: the no-show refund is one fixed transfer the worker pre-signs at accept (escrow nonce 1, the whole wage, back to the hirer, memo `QHR2:<taskId>`). Release = worker + workerB + verifierA + verifierB. Research, sources and live proof (C1-C9): `docs/CUSTODY_RESEARCH.md`. Tasks created before custody v2 used the 4-key threshold-3 escrow described below, where the team held the threshold.

The earlier (v1) escrow account has four keys `{agent, worker, verifierA, verifierB}` and credential threshold 3, so the chain accepts a spend only if at least 3 of the 4 distinct keys signed it.

- Every valid 3-key subset contains **at least one verifier key** AND **at least one party key** (agent or worker). That is verified by a unit test that enumerates all 15 non-empty subsets (`packages/chain/test/escrow-security.test.ts`) and on testnet by E2 (4 single keys rejected), E3 (6 pairs rejected) and E4 (agent + worker rejected).
- The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. For custody v3 tasks (every new task) there is no hirer key on the escrow, so a hirer, worker and one verifier colluding (E4b) cannot be assembled; what remains is the worker and both verifier services colluding, and Protocol-Level Locks are the end state. For custody v1 and v2 tasks E4b is still open (disclosed). Custody v2 (new tasks): a spend needs 4 distinct keys of the 5 and the team holds 3, so the team alone cannot move a locked wage anywhere except back to the hirer before payout. v1 tasks: the team held 3 of the 4 keys at threshold 3, so the operator could move a wage. In both, our verifier service enforces the order (it reads the contract's recorded decision before it signs) until Protocol-Level Locks. The recorded transaction E4b shows that agent + worker + one verifier key can also move a wage at protocol level.
- "Both verifier keys" is **service policy only**. The chain also accepts agent + worker + one verifier key (E4b is a transaction that proves it). Why it needs the hirer's own key, and the two ways it closes on the protocol: [docs/E4b.md](docs/E4b.md). The verifier process enforces that both of its keys co-sign, and the API will not build a transfer without it.

Residual risk, stated plainly: a verifier plus one party (agent or worker) could collude and move the wage, because that is a valid 3-key subset. The mitigation is the `qhands_policy` contract attest step: the verifier reads `view_task` itself, sends `attest_release` / `attest_refund`, waits for finalized success and only then co-signs. The attest tx hash travels in the PLT memo (`HND1A:<hash>`) and both client sides verify it before signing. `requirePolicyAttest` is ON by default.
</details>

<details>
<summary><b>Where the keys live</b></summary>
<br>

- `apps/verifier` is a separate process on its own port. It holds verifier keys A and B per task in `data/verifier-keys.private.json`, encrypted at rest with AES-256-GCM (see "Verifier key-encryption key" under Not done yet: environment variable on the hosted service, derived from the team seed only for local runs). The API task book (SQLite) holds no verifier private key; this is checked in E8 by searching both files for the decrypted key bytes.
- The API talks to the verifier over HTTP; every request carries an HMAC over method, path, timestamp and body (`VERIFIER_HMAC_SECRET`, 60 s window, single use).
- The verifier does not take the API's word for anything it can read itself. Before co-signing a release or refund it reads the escrow from the chain (custody v2: 5 keys, threshold 4, its own keys at indexes 2 and 3; tasks from before v2: 4 keys, threshold 3, EUDemo balance at least the wage), recomputes the transfer digest, checks that the transfer is exactly "whole wage, escrow to the declared recipient", verifies the worker (release) or agent (refund) signature against the key the **chain** holds for that index, checks that the stated reason fits the facts (a release needs a proof; auto-release needs deadline plus grace; a no-show refund needs a passed deadline and no proof), and never signs both directions for one escrow. What it still takes from the API: the task facts (reason, proof hashes, deadline). That residual trust is what the policy attest step is for.
- Run it: `VERIFIER_KEK=<64 hex> VERIFIER_HMAC_SECRET=<secret> pnpm tsx apps/verifier/src/server.ts`, then start the API with the same `VERIFIER_HMAC_SECRET` and `VERIFIER_URL`.
</details>

<details>
<summary><b>Agent control proof</b></summary>
<br>

`POST /tasks` needs more than a valid registry badge. By default (`requireAgentAccountMatchesRegistry` = true) the agent calls `GET /agent-challenge`, signs the returned single-use message with the key of the token's registry owner account or its `agentWallet` (Concordium `signMessage`), and sends it as `control`. The API verifies it with web-sdk `verifyMessageSignature` against the keys read from the chain. A wrong key, a valid signature by another account, a replayed challenge, an edited challenge and an expired challenge are all refused (unit tests). Challenges are tracked in memory, so a restart forgets used ones; they still expire after 10 minutes.
</details>

## What is real, what is test

<table>
<tr><th align="left">Real, on testnet</th><th align="left">Test or not done</th></tr>
<tr>
<td valign="top">

- Every transaction linked in this README
- Concordium registry badges for agents 1716 and 1722
- Verify &amp; Access presentations from a real Browser Wallet (worker and agent owner)
- x402 payments between agents, with memos
- The contract's on-chain refusals (E13, E14) and the node's key refusals (E2–E4, C3–C6, C9)

</td>
<td valign="top">

- The EUDemo token is a test token, and everything runs on testnet
- Worker accounts are TEAM DEMO accounts from the team's own test identity
- No outside user has verified yet
- The order (the contract records its decision first) is enforced by our verifier service until Protocol-Level Locks
- No mainnet, no HSM, no photo provenance (C2PA)

</td>
</tr>
</table>

<details>
<summary><b>The full statement</b>: what has run on chain, and who owns which role</summary>
<br>

QHands lets an AI agent hire a nearby human through MCP. Wages are escrowed on Concordium in a 4-key account with no hirer key (threshold 4; the team holds the two verifier keys, see custody v3 below), the worker sends a sealed photo, the `qhands_policy` contract attests the state change, and the release memo carries the attest tx hash. Everything targets **Concordium TESTNET** with the **EUDemo** test token. No mainnet, no real funds.

What has run on chain today: the 4-key escrow probes E1-E7; the `qhands_policy` deployments; the registered agents (tokens 1716 and 1722, valid badges); the integrated loop end to end on `qhands_policy` (E8 and E12: post_task, accept, submit_proof, attest_release by the verifier, release with the attest tx hash in the PLT memo, Q-Seals, anchor, `/replay`); E13, where the contract itself rejects an expired-record accept, an early refund, a release without proof and an accept after the deadline; real `/demo/run` loops on TEAM DEMO accounts; two Q3 history-root anchors; and the live attack sweep. **Verify & Access V1, run once for real:** on production a worker used the Concordium Browser Wallet, the verifier checked the presentation and the contract recorded the worker (see "Real Browser Wallet run" below). That worker is a TEAM DEMO account made from the team's own test identity, and the live-camera proof step was not done on that task. No outside user has verified yet. **No-show auto-refund:** on the hosted server, task T-a3509b4611 was never worked; after deadline + 24 h the contract recorded the refund and the sweeper alone returned the wage to the account that funded it ([`53f010cf…`](https://ccdexplorer.io/testnet/transaction/53f010cf023372030be5925b1017a9a3b488c9e5ffe6f3ae19a3cedd5e08ba50), custody v3, keys 0 to 3, no hirer key). It landed 46 hours after its due time because of a recipient-rule bug, fixed in `509d138` (`JUDGES.md` R18).

Owner: the QHands team. All testnet roles are derived from one team seed (the file is read programmatically, never printed or committed).
</details>

### Not proven live

| Item | Status |
|---|---|
| Verify & Access V1 worker path | Ran live through a real Browser Wallet three times, each anchored on chain (request and audit): the worker on a TEAM DEMO account (see "Real Browser Wallet run"), the agent owner of 1716, and the business legal name behind it (simulated test issuer). The live-camera proof and payout for a wallet worker ran on T-2fd68914ac (photo on a separate phone, wage released to the V&A-recorded worker `39HkWKUN…`, custody v1, team identity; see "Earlier run: phone photo on custody v1"). A custody-v2 run with the worker's own keys (made in the worker browser) ran on T-35c9f4f4d8 (see "Worker-held keys run, end to end"). Not run: any outside user. Demo workers without a wallet carry a labelled DEV_DEMO record. |
| Hosting | Free-tier testnet deployment, see "Hosted" above. No uptime promise: services sleep, and the free Postgres expires on 2027-01-03. Paid hosting, an HSM and multiple instances are in `docs/PATH_TO_PRODUCTION.md`. |

Early prototype runs on a separate developer account are not part of this submission.

### Not done yet

- Worker verification for the no-wallet demo is a labelled TEAM DEMO record. The V1 path ran three times with a real wallet on team accounts (worker, owner, business), all anchored; no outside worker has verified.
- Verifier key-encryption key, stated once: on the hosted deployment it is the secret environment variable `VERIFIER_KEK` of the `qhands-verifier` service (a Render secret, never in the repo), and the AES-256-GCM encrypted per-task key file is stored in Postgres; anyone holding both the variable and the file, which means the operator, can decrypt it. There is no HSM. When run locally and `VERIFIER_KEK` is not set, the code derives the key from the team seed.
- Used agent-control challenges are kept in memory only.
- Each escrow also holds 100 EUDemo credited by the testnet faucet when it is allow-listed (testnet artifact).
- No photo provenance (C2PA), no per-person bans, no mainnet.

## What is proven

<details>
<summary><b>Newest passing run of every probe, with hashes</b> (generated by <code>pnpm readme:proven</code>)</summary>
<br>

<!-- PROVEN:START -->
Newest passing run of each probe, testnet, team test accounts. Generated by `pnpm readme:proven`. Runs used: 4 evidence runs, 2026-12-03, 2026-12-04, 2026-12-04, 2026-12-04.

| Probe | Result | What | Checks | Transactions | Run (UTC) |
|---|---|---|---|---|---|
| E1 | PASS | Create 4-key, threshold-3 escrow account | 8/8 | [b8044e526e…](https://ccdexplorer.io/testnet/transaction/b8044e526e613476d29869e4fe06c4c33a603d47814263a5183e787f2f5c7d5c)<br>[f1dc4478f2…](https://ccdexplorer.io/testnet/transaction/f1dc4478f2547a29196faebd7a978b550f4e08a61988ffcf0d8375efe94377c0) | 2026-12-03T23-45-08 |
| E2 | PASS | Every single-key transfer is rejected (4 keys) | 8/8 | none (refusals happen before any transaction) | 2026-12-03T23-45-08 |
| E3 | PASS | Every 2-key pair is rejected (all 6 pairs) | 13/13 | none (refusals happen before any transaction) | 2026-12-03T23-45-08 |
| E4 | PASS | Agent + worker without the verifier is rejected (possible in an earlier 2-of-3 design, closed by the 4-key design) | 2/2 | none (refusals happen before any transaction) | 2026-12-03T23-45-08 |
| E4b | PASS | DESIGN FINDING: agent + worker + ONE verifier key is valid at protocol level | 1/1 | [7af72bfe65…](https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401) | 2026-12-03T23-45-08 |
| E5 | PASS | Release: verifierA + verifierB + worker pays the worker, who holds 0 CCD, fee sponsored | 6/6 | [9baf22e274…](https://ccdexplorer.io/testnet/transaction/9baf22e2745078b1583f1af5fe6db49c353b64e776779700311d21f1b6cb5438)<br>[d306db27f0…](https://ccdexplorer.io/testnet/transaction/d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159) | 2026-12-03T23-45-08 |
| E6 | PASS | Refund: verifierA + verifierB + agent returns the wage on a second escrow | 4/4 | [a5f03ede10…](https://ccdexplorer.io/testnet/transaction/a5f03ede103154e7cd5afe2d9e21502d198b380a0b2ac57602c770883498708e)<br>[e4698ed400…](https://ccdexplorer.io/testnet/transaction/e4698ed400f9dd794873fc189518b8c88193cadaedc0a35b8c09da956af1e514)<br>[8d160a2a05…](https://ccdexplorer.io/testnet/transaction/8d160a2a0537e237e51ca9e600da4ffa12b614c03648d2effedfa622acc0d5f1) | 2026-12-03T23-45-08 |
| E7 | PASS | Proof anchor: sponsored RegisterData, readback matches | 7/7 | [3909273360…](https://ccdexplorer.io/testnet/transaction/390927336051b76c8890fabee9d7de5cfbbb81eab821cd1fba7eb40c4a1a496c) | 2026-12-03T23-45-08 |
| E8 | PASS | Full loop: MCP client hires, scripted worker accepts and submits a proof photo, agent approves, wage lands, proof anchored, replay is all checks | 27/27 | [7eb02f6775…](https://ccdexplorer.io/testnet/transaction/7eb02f67755578357ae5b41ff67e0728be67906324a674f63544f9bc69a9f0c9)<br>[ca719b83b7…](https://ccdexplorer.io/testnet/transaction/ca719b83b791f12d0c38652e179b7669f4d8cc76284adec3c2e5982212ca04a1)<br>[7451478c48…](https://ccdexplorer.io/testnet/transaction/7451478c48cd84a1c9589c73311c5e5eab8088c0a034d55aa706fa89f5894502)<br>[09695fa3cf…](https://ccdexplorer.io/testnet/transaction/09695fa3cfc8a317194af12a012e38aa7ad2a35e64bd92c938dc82a5ac7fab92) | 2026-12-04T00-34-35 |
| E12 | PASS | Integrated happy path on qhands_policy: every contract step sent from team test accounts, attest tx hash carried in the PLT memo, replay joins all steps | 27/27 | [ad4b90edb0…](https://ccdexplorer.io/testnet/transaction/ad4b90edb0787d3452c8ecf5e2e7f9adc77b8547282b7f56ee631bd39ed26644)<br>[2648cca5e0…](https://ccdexplorer.io/testnet/transaction/2648cca5e0c2bd78a3e1bad5719bde93f6bd027cdb12be6dff01f49432af2e8f)<br>[fb677b46c0…](https://ccdexplorer.io/testnet/transaction/fb677b46c069a8e8f3ae1af08ccf9f4f47b8c817b825026eeb8cb830b1f8e36e)<br>[8641df2f33…](https://ccdexplorer.io/testnet/transaction/8641df2f33c969869cc9d3868acf5017b8c5d44249c3f51c39271e9ca5d976d9) | 2026-12-04T00-34-35 |
| E13 | PASS | On-chain refusals by the contract: expired-record accept, early refund, accept after deadline, release without proof | 6/6 | [fe67e35f30…](https://ccdexplorer.io/testnet/transaction/fe67e35f30ac9d14321efec10004dd7b45df5da326e0a105a5eb72c18fc7e9bc)<br>[f7327dfe1d…](https://ccdexplorer.io/testnet/transaction/f7327dfe1d402bf88946804f1cfcb9c7ced6a7f3fa749afd050c1310e04d7ae6)<br>[94851fed39…](https://ccdexplorer.io/testnet/transaction/94851fed399a3b9f8e08189863994b6d6da1507338c513b4f610ba99d09afe21)<br>[da2bd2e242…](https://ccdexplorer.io/testnet/transaction/da2bd2e242fcde8785c340f8e484799fa5b71df6aeb4089a1087b3c88c25fe38)<br>[b5e32b9aef…](https://ccdexplorer.io/testnet/transaction/b5e32b9aef4f1780f0b35850edb42b456475fadad28eb3a0ac466e6a719de8fe)<br>[76bacc59ed…](https://ccdexplorer.io/testnet/transaction/76bacc59ed42084dee14188428c90918c058c11db9b39221117d110a7f173886)<br>[3f9e2ba844…](https://ccdexplorer.io/testnet/transaction/3f9e2ba844e94b4373102b2cdaf39d92696eb81cff84a68a7dc19d20c0af723d) | 2026-12-04T00-29-15 |
| E14 | PASS | On-chain refusals by the contract: wrong residence, self-dealing | 3/3 | [86ba5578df…](https://ccdexplorer.io/testnet/transaction/86ba5578dfea776242075af047da82bf1ded0c0d485a1dacfd3b6fcc054ab4da)<br>[3ed8ddcf5f…](https://ccdexplorer.io/testnet/transaction/3ed8ddcf5f36e8a1c258b10f305fbdf8f8364b28be751f4ec2db15443010dd6c)<br>[e9e9383ad2…](https://ccdexplorer.io/testnet/transaction/e9e9383ad26ddb01212a54727c1bb6489be71c9cbdc2c9ead17e9ed34f2dcb90)<br>[9a52b1aad9…](https://ccdexplorer.io/testnet/transaction/9a52b1aad9844bc81b915e3a82e50af574a5688d296b3920a95e6273bd2e6526)<br>[a2825cf70d…](https://ccdexplorer.io/testnet/transaction/a2825cf70d257847e17493a7d64ad118ccc53974c782aa06b1ee3b7ccea4c15b) | 2026-12-04T21-03-18 |

Transactions listed: 29 (29 distinct).

<!-- PROVEN:END -->
</details>

## Proof table

One CCDExplorer link per flow, testnet. The evidence file named in each row holds the hashes. Refusals have no transaction: the node or the API refuses before anything is broadcast, and the row says so. Full runs, with every transaction and what each run is not: [JUDGES.md](JUDGES.md).

| Flow | One link | Evidence |
|---|---|---|
| Hire a verified human, live phone photo, custody v3, all 4 keys, owner consent (T-2d156bb699) | [release](https://ccdexplorer.io/testnet/transaction/41e6c70475d5bba9c9e92ced282ec899189ad867100970dcfba0b6c587ba0128) | `docs/evidence/live-run-2026-12-09.md` |
| Owner consent `QHC1` from the Browser Wallet, named by the fund memo `QHF1` and the receipt | [consent](https://ccdexplorer.io/testnet/transaction/3df520e17ff20c89d44650c2cf81da09fb52461b77d0bdd5085b9a2d1ebc5c0e) | `docs/evidence/live-run-2026-12-09.md` |
| Paid photo check: 1716 pays 1722 over x402 before the wage moves | [x402](https://ccdexplorer.io/testnet/transaction/aad10c73fb1aec57fe813e85f6763e0661a156ddfc4fd08a59e8ffd22c7e97e6) | `docs/evidence/live-run-2026-12-09.md` |
| Photo with an old word refused: 1722 not paid, nothing released (T-ea0ae82fd8) | none: refused before payment; [fund](https://ccdexplorer.io/testnet/transaction/0e6c1cc0959a9d841f7cca7cd708899872183f310f52a9562610b0570c924bef) shows the locked wage | `docs/evidence/live-run-2026-12-09.md` |
| Hire a verified human, end to end: self-custody worker, custody v2 (T-35c9f4f4d8) | [release](https://ccdexplorer.io/testnet/transaction/baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310) | `evidence/self-custody-v2-T-35c9f4f4d8.json` |
| Hire a verified human, phone photo, wallet worker, custody v1 (T-2fd68914ac) | [release](https://ccdexplorer.io/testnet/transaction/25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8) | `evidence/phone-photo-run-T-2fd68914ac.json` |
| Hosted custody v2 release through both verifier services, TEAM DEMO accounts (T-a68408cf1d) | [release](https://ccdexplorer.io/testnet/transaction/ce2e62a8a2120d4b9f0cf8685e5ce74f464bf04661c19100d1ea20bdbf93fa46) | `evidence/custody-v2-hosted-2026-12-05T06-43-09-333Z.json` |
| Worker accepts in the Browser Wallet, sponsored, holding 0 CCD | [accept](https://ccdexplorer.io/testnet/transaction/bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d) | `evidence/wallet-real-run-2026-12-04.json` |
| Verify & Access, 18+ and country of residence, worker | [request](https://ccdexplorer.io/testnet/transaction/543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b) | `evidence/wallet-real-run-2026-12-04.json` |
| Contract records the verified worker (`record_worker`) | [record_worker](https://ccdexplorer.io/testnet/transaction/48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e) | `evidence/wallet-real-run-2026-12-04.json` |
| Owner identity of agent 1716 (Verify & Access from its own wallet) | [request](https://ccdexplorer.io/testnet/transaction/67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45) | `evidence/owner-proof-1716-2026-12-04T22-28Z.json` |
| Business behind agent 1716 (simulated test issuer) | [binding `QHB1`](https://ccdexplorer.io/testnet/transaction/8f7da18f561fde5eb975bf25584c2f88cf8fd6358641cfa20db831c43e3ad656) | `evidence/business-proof-1716-2026-12-05T00-04-21-721Z.json` |
| Owner consent anchor (`QHC1`) for a hire above the cap | [anchor](https://ccdexplorer.io/testnet/transaction/264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993) | `evidence/a2a-2026-12-04T04-40-11-042Z-owner-consent.json` |
| Agent pays agent over x402 (1716 pays 1722, hosted) | [payment](https://ccdexplorer.io/testnet/transaction/bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2) | `evidence/a2a-2026-12-04T18-56-02-359Z-x402-agent-to-agent-hosted.json` |
| Agent pays QHands over x402 (1722 pays 1716) | [payment](https://ccdexplorer.io/testnet/transaction/0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87) | `evidence/a2a-2026-12-04T19-06-12-789Z-x402-qhands-gets-paid.json` |
| Agent hires agent through the hosted MCP (`hire_agent`) | [hire](https://ccdexplorer.io/testnet/transaction/7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd) | `evidence/mcp-hosted-hire-agent-2026-12-04T19-11Z.json` |
| Agent card v4 set on chain (agent 1716: custody v3 wording, A2A, verdict, verify) | [`setAgentURI`](https://ccdexplorer.io/testnet/transaction/3e36adcc67c9566716fcb68815b57fa5d2d1dd662df5788c8d175afc6bb57748) | `evidence/set-agent-card-1716-v4-2026-12-06.json` |
| Agent card v3 set on chain (agent 1716) | [`setAgentURI`](https://ccdexplorer.io/testnet/transaction/4d5df6633ac0fa33c9775bd70d54001295c0907623a0f101b74f53e238c0e662) | `evidence/set-agent-card-1716-v3-2026-12-05T07-10-41Z.json` |
| Agent's EVM key bound to its owner account (CIS-8) | [`registerExternalKey`](https://ccdexplorer.io/testnet/transaction/473bd68989aa8724d82556dd9b9c66b3baa6ca30f5fe0ed2f80e02626eb134b5) | `evidence/a2a-2026-12-04T04-27-36-491Z-cis8-binding.json` |
| Receipt anchored on chain after release (`RegisterData`) | [anchor](https://ccdexplorer.io/testnet/transaction/e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16) | `evidence/self-custody-v2-T-35c9f4f4d8.json` |
| Pre-signed no-show refund returns the wage to the hirer only (custody v2 probe C7) | [refund](https://ccdexplorer.io/testnet/transaction/30c6ed74f92e6d9c075ebad7cf1ce47ebcea07380358ed137fe0831f1396a352) | `evidence/custody-v2-2026-12-04T22-22-09-910Z.json` |
| Release signed by 4 of 5 custody v2 keys (probe C8) | [release](https://ccdexplorer.io/testnet/transaction/c55d464a91060f51b3a51c109375f1133b16f1d81f40f5ce6d65ff5d0d1b7b55) | `evidence/custody-v2-2026-12-04T22-22-09-910Z.json` |
| Contract refuses an accept with an expired worker record (`WorkerExpired`) | [refusal](https://ccdexplorer.io/testnet/transaction/94851fed399a3b9f8e08189863994b6d6da1507338c513b4f610ba99d09afe21) | `evidence/m1-run-2026-12-04T00-29-15-619Z.json` |
| Contract refuses an early refund (`RefundNotDue`) | [refusal](https://ccdexplorer.io/testnet/transaction/da2bd2e242fcde8785c340f8e484799fa5b71df6aeb4089a1087b3c88c25fe38) | `evidence/m1-run-2026-12-04T00-29-15-619Z.json` |
| Contract refuses a worker of the wrong residence (E14) | [refusal](https://ccdexplorer.io/testnet/transaction/e9e9383ad26ddb01212a54727c1bb6489be71c9cbdc2c9ead17e9ed34f2dcb90) | `evidence/m1-run-2026-12-04T21-03-18-610Z.json` |
| Contract refuses self-dealing (the poster accepts its own task, E14) | [refusal](https://ccdexplorer.io/testnet/transaction/a2825cf70d257847e17493a7d64ad118ccc53974c782aa06b1ee3b7ccea4c15b) | `evidence/m1-run-2026-12-04T21-03-18-610Z.json` |
| Node refuses every single key and every pair of the 4-key escrow (E2, E3) | none: refused before broadcast | `evidence/m1-run-2026-12-03T23-45-08-950Z.json` |
| Node refuses the team alone, and a redirected refund (custody v2 probes C1 to C9) | none: refused before broadcast | `evidence/custody-v2-2026-12-04T22-22-09-910Z.json` |
| E4b: the protocol accepts hirer + worker + one verifier key on the 4-key escrow | [transaction](https://ccdexplorer.io/testnet/transaction/7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401) | `evidence/m1-run-2026-12-03T23-45-08-950Z.json` |
| Sponsored payer at 0 CCD (agent 1716's payment account) | [drain](https://ccdexplorer.io/testnet/transaction/5ac430ef9dcc37b4e62e20a8bc492a62a063c348fd3b9fb08fd0c99c93b03f7d) | live `/health` (`payerCcdZero`) |
| Full loop on TEAM DEMO accounts, probe E8 (MCP client hires, scripted worker, release, anchor): escrow account created | [deploy](https://ccdexplorer.io/testnet/transaction/7eb02f67755578357ae5b41ff67e0728be67906324a674f63544f9bc69a9f0c9) | `evidence/m1-run-2026-12-04T00-34-35-917Z.json` |
| Open: no-show task `T-a67d23b7e6`, refund decision recorded, refund not finished | [attest](https://ccdexplorer.io/testnet/transaction/14711f0f4c04f9bc48a932dd735137f9615edecc8196912ce767ba035327ab53) | not in `evidence/` (owner note); see [JUDGES.md](JUDGES.md) |

## MCP tools

Connect any MCP client to **`https://qhands-api.onrender.com/mcp`** (streamable HTTP), or run `pnpm mcp` for stdio.

| Tool | What it does |
|---|---|
| `hire_human` | Posts a task for a verified human near a place. The wage is locked on chain in a 4-key escrow that needs all 4 signatures (custody v3, no hirer key) before they go; they photograph a one-time nonce word. |
| `hire_agent` | Hires another badge-verified agent for digital work, paid over x402 with a task memo, after both sides check each other's Concordium badge. |
| `task_status` | The task's state with explorer links. A sealed photo is decrypted locally and returned for checking. |
| `approve` | Approves the proof. The wage is released on chain, and a hybrid-signed receipt is created and anchored. |
| `reject` | Rejects with a reason and opens a dispute. The wage stays locked, and a wrongful rejection still pays the worker. |
| `who_is_behind` | Identity facts for the hiring agent: registry token, owner, signer, payment wallet, badge. No reputation score. |
| `art12_record` | The EU AI Act Art. 12 style log record for a task, with transaction hashes and no personal data. |
| `receipt` | The public proof: escrow structure, signer sets read from the chain, receipt verification, anchor readback. |

## For other agents, and checking us without trusting us

- **A2A:** JSON-RPC 2.0 at `https://qhands-api.onrender.com/a2a` (`message/send`, `tasks/get`), Agent Card at `https://qhands-api.onrender.com/.well-known/agent-card.json`. Skills `hire_human` and `hire_agent` (plus `task_status`, `approve`, `reject`) run through the same tool code, input limits, owner-consent cap and spend guard as the MCP server, with a per-caller rate limit on top. Testnet only.
- **[SKILL.md](apps/web/public/SKILL.md):** how another agent uses QHands (MCP, A2A, x402, REST, limits), served at `https://qhands.vercel.app/SKILL.md` and `https://qhands-api.onrender.com/SKILL.md`.
- **GitHub Action** `goat-dev8/qhands-verify-action@v1`, listed on the [GitHub Marketplace](https://github.com/marketplace/actions/qhands-verify).
- **Verification CLI** (`packages/verify`, `pnpm build:verify`, then `node packages/verify/dist/cli.js task <T-id> --chain` or `day <date> --chain`): re-checks a day root, one seal's inclusion proof and a task's receipts and Q-Seals against Concordium testnet, trusting neither the API nor Ed25519. Published on npm as [`qhands-verify`](https://www.npmjs.com/package/qhands-verify): `npx qhands-verify@0.2.0 task T-2d156bb699 --chain`. The GitHub Action [goat-dev8/qhands-verify-action](https://github.com/goat-dev8/qhands-verify-action) (`@v1`) runs it on a schedule; its self-test job re-verifies a live task on GitHub's runners. See [docs/PUBLISHING.md](docs/PUBLISHING.md).
- **Sybil disclosure:** one Concordium identity can create several accounts and QHands has no per-identity uniqueness check; see [docs/SYBIL.md](docs/SYBIL.md) for what V&A limits and per-account limits do and do not stop.
- **Committed check:live run log:** `pnpm check:live:log` writes `evidence/check-live-<UTC date>.log`, one line per claim, headline count = claims that ran.

## Demo video

The 2:43 demo video is linked from the hackathon submission page. Everything in it ran live on testnet; the voice-over transcript and the task ids are in [docs/DEMO_VIDEO.md](docs/DEMO_VIDEO.md).

## Run it yourself

```bash
pnpm install
pnpm test                 # every test of the packages and apps except the web app; the CI run prints the exact count in its summary (no number is kept here so it cannot go stale)
pnpm check:live           # re-checks every hosted claim against the chain
pnpm test:chain E1-E7     # live escrow probes (about 50 CCD of sponsor fees; needs the team seed file)
pnpm readme:proven        # regenerates "What is proven"
```

<details>
<summary><b>Hosted services, free-tier notes and the hosted security layout</b></summary>
<br>

| What | URL |
|---|---|
| Web app | https://qhands.vercel.app |
| API + MCP (streamable HTTP at `/mcp`) | https://qhands-api.onrender.com |
| Verifier (separate service, own keys) | https://qhands-verifier.onrender.com |
| Escrow factory (one endpoint, HMAC only) | https://qhands-factory.onrender.com |

Everything is on the Concordium TESTNET and on free plans: Render services sleep when idle (the first request after a pause can take about a minute), the web app is a static Vercel deployment that proxies `/api` to the API service, and `/demo/run` is limited to 30 runs a day. State (task book, proof and history keys, rate limits, the credential index) lives in a free Render Postgres, encrypted per file for the API and verifier. **That free database expires on 2027-01-03 (Render shows `expiresAt 2027-01-03T01:13Z`); after that date the hosted demo loses its state and must be recreated.** Re-run every claim with `pnpm check:live`.

Security model of the hosted layout: the seed is never uploaded. The API holds role keys only (owner, sponsor, agent, anchor, DEMO worker); the verifier holds its own three keys in a separate service; the escrow factory holds the identity secrets (credential-deployment inputs derived from the seed). **Identity secrets sit on one isolated testnet service; a leak allows creating testnet accounts on that identity, not moving funds.** The factory has one endpoint (`POST /escrow`), accepts only requests HMAC-signed by the API (60 s timestamp window, every nonce accepted once and remembered in Postgres), allows 40 escrows a day and credential indexes up to 180 of 200, never signs or sends a transaction, and the API re-checks that every payload it returns holds exactly the four keys it asked for. Full table and steps: `docs/HOSTING.md`.
</details>

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#1A1915','primaryTextColor':'#EDE6D6','primaryBorderColor':'#D7F25A','lineColor':'#9C968A','clusterBkg':'#11100D','clusterBorder':'#3A382F'}}}%%
flowchart LR
    subgraph Clients
      MCP[MCP client / AI agent]
      WEB[apps/web · React]
      WAL[Concordium Browser Wallet]
    end
    subgraph Hosted
      API[apps/api + apps/mcp<br/>task book · /proof · /replay]
      VER[apps/verifier<br/>own keys · attest · co-sign]
      FAC[apps/factory<br/>escrow accounts · HMAC only]
    end
    subgraph Chain[Concordium testnet]
      POL[qhands_policy contract]
      REG[CIS-8004 agent registry]
      ESC[escrow accounts · EUDemo PLT]
      ANC[RegisterData anchors]
    end
    MCP --> API
    WEB --> API
    WAL --> POL
    API --> VER
    API --> FAC
    API --> REG
    API --> POL
    VER --> POL
    VER --> ESC
    API --> ANC
    FAC --> ESC
```

- `packages/chain`: client with retry and secret redaction, team role derivation (`roles.ts`), escrow, EUDemo, anchor, `qhands_policy` helpers (`policy.ts`), read-only CIS-8004 registry reader, credential-index allocator, sponsor budget, verifier wire protocol.
- `packages/receipt`: canonical JSON, Ed25519 + ML-DSA-65 hybrid, Q-Seals (`qseal.ts`), Merkle + SLH-DSA day roots (`history.ts`), ML-KEM-768 + X25519 sealed proofs.
- `apps/api`: Hono + SQLite task book, policy-mode lifecycle, `/replay`, `/proof`, `/history`.
- `apps/verifier`: key store, HMAC server, on-chain re-checks, `attest`, `recordWorker`, V1 path.
- `apps/mcp`: MCP server (stdio and HTTP). `apps/web`: React front end (`/`, `/try`, `/attack`, `/w`, `/roadmap`, `/judges`).
- `contracts/qhands_policy`: Rust contract. `scripts/`: `setup-accounts`, `deploy-policy`, `register-agent` (dry-run only), `test-chain`, `qhands` CLI, `q3-live`.

Reproduce: `pnpm install`, `pnpm test`, `pnpm test:chain E1-E7` (about 50 CCD of sponsor fees; needs the team seed file), `pnpm readme:proven`.

Screenshots in `apps/web/screenshots/`, taken from the hosted site (testnet, free tier): `hosted-home.png`, `hosted-try-done.png` (a real hosted loop with its transaction links), `hosted-attack.png` (live attack sweep), `hosted-roadmap.png`. Older local captures: `attack-live.png`, `try-live.png`, `try-live-done.png`. Mock-mode captures, if any, carry `MOCK` in the file name and use synthetic data.

<details>
<summary><b>Accounts and contract</b> (testnet, addresses only)</summary>
<br>

| Role | Account | Credential |
|---|---|---|
| owner (controls the agent token) | `3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A` | 0 |
| sponsor (pays fees) | `4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE` | 1 |
| policy admin | `4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv` | 2 |
| policy verifier (attestor, record_worker) | `3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP` | 3 |
| agent funding account | `46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ` | 4 |
| anchor | `3fy4XnqcpVKWmWDjE2bgyDEuhXRWnDmbAvStpkUXXdtfBcoY72` | 5 |
| TEAM DEMO worker 1 | `4A9hNbbDqDavoZ4KaAtSnDhDxJvDHPjhQRGiWThK1V4gc3dFzn` | 6 |
| TEAM DEMO worker 2 | `39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3` | 7 |

- Contract `qhands_policy`: **new tasks run on `<13232,0>`** (one policy instance per task, accept-as-agent support); **tasks created before that stay on `<13225,0>`** (kept as is). Registry `<12802,0>` (CIS-8004). Module deploy of the first contract [885d9d58...](https://ccdexplorer.io/testnet/transaction/885d9d58714fb217e064ae8e9adca7f4eed5eec323e2141173238e16bb3ebf84) (574.19 CCD), init [a7384cfa...](https://ccdexplorer.io/testnet/transaction/a7384cfae4ce352468c7571652c2c1810dcdc92d291594606432c543b74a9b33) (9.48 CCD); the `<13232,0>` deploy is [400a0bff...](https://ccdexplorer.io/testnet/transaction/400a0bff5491930daf3605c8a4e9063dbc436c0c674390c0a5139d2f93bf7fcc), init [2b11408b...](https://ccdexplorer.io/testnet/transaction/2b11408b0a38820c8026ed3419d8a4db4c641bf53e60d91b673dd5ab5e805d3e). Public facts live in `config/deployment.json`.
- Policy rules enforced by the contract: worker record exists (-13), not expired (-14), residence matches (-15), no self-dealing (-16), not past the deadline (-17), right status (-18), refund only after deadline + 24h or a dispute (-21). `post_task` queries the real registry.
</details>

## Judging criteria map

| Criterion | Where to look |
|---|---|
| **Depth of integration** | Verify &amp; Access from a real wallet for the worker ([run](#real-runs-on-testnet)) and the agent owner ([badge](#8--who-is-behind-the-agent-the-verified-owner-badge)); CIS-8004 registry badges checked on chain before money moves; EUDemo PLT transfers with memos, sponsored so workers hold 0 CCD; x402 between agents; the `qhands_policy` contract records its decision; multi-key escrow ([custody v2](#9--custody-v3-four-keys-all-four-needed-no-hirer-key)). |
| **Credible path to production** | [docs/PATH_TO_PRODUCTION.md](docs/PATH_TO_PRODUCTION.md) (Protocol-Level Locks migration, key hosting, costs), [docs/CUSTODY_RESEARCH.md](docs/CUSTODY_RESEARCH.md), [docs/HOSTING.md](docs/HOSTING.md), the [roadmap](#roadmap). |
| **It works** | [Quick demo](https://qhands.vercel.app/try) in one click, without a wallet; the [real wallet path](https://qhands.vercel.app/w/me); [live phone run, paid and refused](#live-run-9-december-a-paid-photo-and-a-refused-one), [worker-held keys run](#worker-held-keys-run-end-to-end); live refusals on [/attack](https://qhands.vercel.app/attack); `pnpm check:live`; explorer links on every step. |
| **Usefulness** | Agents can act online but not in the physical world. QHands gives them accountable human hands: agent-to-human (`hire_human`) and agent-to-agent (`hire_agent`) under the same public proof, with no reputation scores. |

## Roadmap

- **Post-quantum second witness.** Built in `packages/receipt` (hybrid hire signatures, Q-Seals, an RFC 6962 style daily history root signed with SLH-DSA-SHA2-128s, anchored as plain data with RegisterData `QH1R`). Live today: every hire request and every proof receipt is signed with Ed25519 and ML-DSA-65 together (checked in your browser; the ML-DSA key hash is on chain in the agent's registry metadata). Roadmap: anchoring through Concordium's PQC Attestation Layer when it ships (January 2027 on Concordium's roadmap). The chain itself does not check post-quantum signatures: account signatures on Concordium are Ed25519 today, so we never claim anything is quantum-safe on chain.
- **Protocol-Level Locks.** See [docs/PATH_TO_PRODUCTION.md](docs/PATH_TO_PRODUCTION.md).
- **Daily history roots.** Each finished UTC day with Q-Seals is closed automatically (SLH-DSA signed, anchored as `QH1R` + record hash) by a scheduler in the hosted API, and `GET /history/<date>` and `GET /history/<date>/proof/<sealId>` serve the root and a Merkle inclusion proof. Two roots, 2026-12-02 ([e479840b...](https://ccdexplorer.io/testnet/transaction/e479840b8a2b53b9159cffd8024931976516349b46910f9d4886b31d2d77553b)) and 2026-12-03 ([e9666653...](https://ccdexplorer.io/testnet/transaction/e9666653c1e213d2c4ce58bf8f5d1ae6ad8cc505a30bff69e660d46cc237ce5b)), were anchored on testnet as a self-test from a local database with labelled self-test seals. **Those two records are not served by the hosted API**: the hosted database never held them, and the local bundles and key were not kept, so only the 36-byte anchors exist (the chain stores the record hash, not the record). They cannot be re-verified from the API. Real days are closed from 2026-12-04 on; see [docs/HISTORY.md](docs/HISTORY.md).

## Links

[For judges, step by step](JUDGES.md) · [Verify](https://qhands.vercel.app/verify) · [Audit](https://qhands.vercel.app/audit) · [Verdict](https://qhands.vercel.app/verdict) · [Integration map](docs/INTEGRATION_MAP.md) · [Path to production](docs/PATH_TO_PRODUCTION.md)

[Live app](https://qhands.vercel.app) · [For judges](https://qhands.vercel.app/judges) · [MCP endpoint](https://qhands-api.onrender.com/mcp) · [Custody research](docs/CUSTODY_RESEARCH.md) · [Key map](docs/KEY_MAP.md) · [Custody options](docs/CUSTODY_OPTIONS.md) · [Hosting](docs/HOSTING.md) · [Path to production](docs/PATH_TO_PRODUCTION.md) · [x402 facilitator](docs/X402_FACILITATOR.md) · [Evidence](evidence/)

## License

MIT, see [LICENSE](LICENSE). The repository is public. It contains no keys or seeds; the team seed and every private key file stay outside it, and a full-history secret scan was run before it was made public. Everything here runs on Concordium testnet with a test token only.

<p align="center"><sub>QHands · Concordium testnet · EUDemo test token</sub></p>
