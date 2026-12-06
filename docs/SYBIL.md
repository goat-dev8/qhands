# Sybil disclosure: what one Concordium identity can and cannot do here

QHands uses Concordium identities to make workers and agent owners accountable. This page says plainly what that does and does not prevent. Everything is on Concordium **testnet**; EUDemo is a test token.

## What an identity proves

- **Worker.** Concordium Verify & Access (V&A) V1 shows, from the worker's own wallet, that the worker **account** is controlled by a verified adult (18 or older) with a stated country of residence. The verifier checks the presentation with the node and writes a worker record for that **account address** on the policy contract, with an expiry. The contract only lets accounts with a valid, unexpired record accept a task. No name, no document and no identity number reaches QHands.
- **Agent owner.** The same V&A path can show that a verified adult controls the owner account of the agent's CIS-8004 token (QHO1 anchor), and a business account can show a legal name (test issuer on testnet, not checked against a company register).

## What one identity can do

- **Make several accounts.** Concordium lets one identity create many accounts (the factory in this project uses about 200 credential slots per identity). V&A proves attributes of one **account**, not "this is a different human from every other account". QHands has **no per-identity uniqueness check**, and neither does the contract. One person can therefore verify several accounts (each needs its own wallet presentation) and use them as several workers, or as the agent owner of several agents.
- **Hire and work for themselves.** One person can be the hirer (through an agent they own) and the worker (through a second verified account). Nothing in the protocol stops this; the wage then only moves between the person's own accounts. A task like that adds no real-world evidence, so a hirer should treat an unknown worker's proof as what it is: a photo with a one-time nonce word, a time window, a radius and an image check.
- **Farm anything that is counted per account.** Any number a reader sees that counts accounts is a count of accounts, not of people.

## What limits it

- **V&A request budget (spends testnet CCD from the verifier account):** 3 verification requests per account per UTC day and 30 in total per UTC day. This slows farming; it does not stop one person with several accounts.
- **Per-account and global daily limits on the hosted demo:** live demo runs (30 a day), agent-to-agent hires (40 a day, price capped at 0.2 EUDemo), phone capture sessions (10 a day), and for the A2A door 20 requests a minute and 6 hires an hour per caller plus 20 `hire_human` a day overall.
- **Money limits:** wage at most 10 EUDemo; above 1 EUDemo the agent owner must approve the exact question with a wallet signature or a QHC1 anchor.
- **Worker records expire** (the contract stores the expiry); an expired record must be renewed with a new presentation.
- **Release needs the evidence and two verifiers:** a worker cannot be paid without a proof that passes the nonce, radius, time and image checks, the contract's decision, and signatures from verifier A and verifier B. Self-dealing does not bypass these, it only removes the adversary.

## What it does not do

- It does not make a worker unique, does not rate workers, and keeps no reputation score.
- It does not stop one person from controlling the hirer and the worker (see above).
- On testnet the demo workers are labelled TEAM DEMO and use a DEV_DEMO record, not a verified identity. No outside user has verified so far.
- A production system would need a per-identity uniqueness signal from the identity layer (for example a nullifier-style value from the identity provider) and per-identity limits; Concordium V&A V1 does not hand QHands one today, and we do not simulate it.
