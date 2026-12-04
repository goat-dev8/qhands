# Key map (R19)

Names and locations only. No key, secret or seed value appears in this repository, in this file, or in any log. "Hosted" means the testnet deployment described in `HOSTING.md`.

Claim: **no single service, key or pair of keys can move a wage.** An escrow account is a 4-key, threshold-3 account. The agent key and the worker key are held by the agent and the worker; the two verifier keys are held only by the verifier service. Three signatures from three different holders are needed.

| Key / secret | Local (development) | Hosted | What it can do | What it cannot do | Rotation |
|---|---|---|---|---|---|
| Seed (team owner seed) | One file on the owner's machine, read programmatically, never printed, never committed, never uploaded | Nowhere. `QHANDS_HOSTED=1` makes `hd()` throw | Derives every testnet role key and the factory identity | n/a (not present in any hosted service) | New seed, new accounts, new deployment (testnet: rerun `setup-accounts`) |
| Owner key (cred 0) | Derived from the seed | API env `QHANDS_CRED_KEY_0` | Owns the registry token; sends registry updates (card, `setAgentWallet`) | Cannot move escrowed wages; cannot sign for the worker or verifiers | Registry `transferOwnership`-style update, or a new token |
| Agent payment wallet (cred 10, `agentPay`) | Derived from the seed | Not hosted: used only by `scripts/set-agent-wallet.ts` on the owner's machine; address only (`QHANDS_CRED_ADDR_10`) where read | Receives agent payments as set in the registry (`agentWallet`) | Holds no role in any escrow | Repeat `set-agent-wallet` with a new wallet |
| Sponsor key (cred 1) | Derived | API env `QHANDS_CRED_KEY_1` | Pays fees and top-ups for testnet accounts (ledger, daily cap) | Cannot sign an escrow release | Rotate and refund the old sponsor account |
| Policy admin (cred 2) | Derived | Not hosted | Administers `qhands_policy` (set verifier, pause) | Not on any hosted service | New admin via contract update |
| Policy verifier (cred 3) | Derived | Verifier env `QHANDS_CRED_KEY_3` | Sends `attest_release` on `qhands_policy` after its own checks | Cannot release money by itself; the release still needs the escrow signatures | Contract `set_verifier` plus new key |
| Verifier escrow keys A and B (cred 8, 9) | Derived | Verifier env `QHANDS_CRED_KEY_8`, `_9` | Two of the four escrow keys; co-sign releases and refunds only after re-reading chain and contract | Two keys are below the threshold of 3 | Per-task: new escrow account per task, so rotation is new keys for the next task |
| Agent key (cred 4) | Derived | API env `QHANDS_CRED_KEY_4` (demo agent) | Funding and the agent signature on its own escrows | Cannot release without worker + verifier | Rotate demo agent |
| Per-task agent / worker escrow keys | Generated per task on the agent and worker sides | Agent key in the agent (MCP) process; worker key in the worker's browser | One signature each on the escrow of that task | A pair of them is still below 3 | Fresh per task |
| Anchor key (cred 5) | Derived | API env `QHANDS_CRED_KEY_5` | Sends RegisterData anchors (proofs, history roots) | No token movement of wages | Rotate |
| Demo workers (cred 6, 7) | Derived | API env `QHANDS_CRED_KEY_6` (demo worker 1) | Labelled TEAM DEMO worker for `/demo/run` | Not a real worker | Rotate |
| Factory identity secrets (idCredSec, prfKey, blinding and commitment randomness, identity object) | In the local identity file (seed-derived inputs) | One service only: `qhands-factory`, secret file `/etc/secrets/identity.json`, credential numbers 20..180 | Create testnet accounts (credential deployment payloads) on this identity | Cannot sign or move funds; cannot derive a signing key; the API re-verifies every payload | New identity and secret file; used indexes are kept in Postgres |
| Factory HMAC secret | Env on both sides | `qhands-factory` and `qhands-api` env `FACTORY_HMAC_SECRET` | Authenticates API-to-factory calls (60 s skew, one-time nonce) | Does not grant any signing power | Change both envs and redeploy |
| Verifier HMAC secret | Env | `qhands-verifier` and `qhands-api` env `VERIFIER_HMAC_SECRET` | Authenticates API-to-verifier calls | Does not sign anything | Change both envs |
| Verifier KEK (`VERIFIER_KEK`) | Env | `qhands-verifier` env | Decrypts the verifier's own encrypted per-task key file | Not present in the API | Re-encrypt the key file with a new KEK |
| State KEK (`STATE_KEK`) | Env | `qhands-api` env, and the verifier's own KEK | Decrypts the encrypted state snapshot in Postgres (`qh_state`) | Does not sign anything | Re-encrypt snapshot, new KEK |
| Signed proof / Q-Seal / history keys (Ed25519 + ML-DSA-65, SLH-DSA) | Local key files | Restored encrypted from Postgres into the API | Sign QHands proofs, Q-Seals and daily roots | Cannot move funds. PQ is a roadmap second witness | Rotate keys: old signatures stay valid for their dates |
| Arbiter secret (`HANDS_ARBITER_SECRET`) | Env or random per start | API env | Opens `/admin/sweep` and `/history/:date/close` | Cannot sign a release | Change env |
| Render / Vercel / GitHub tokens | The owner's machine only | Never in any service | Deploy and administer hosting | Not in the repo | Revoke in the provider console |

Reading rule: every key above is either in exactly one place or listed with its replica. A hosted service that does not need a key does not receive it. `pnpm tsx scripts/secret-scan.ts <dir>` scans a tree for any of these values before every push.
