# Hosting (testnet, free tier, may cold-start)

Everything below runs on the Concordium TESTNET and on free plans. Nothing here is a production deployment. See `PATH_TO_PRODUCTION.md` for what production needs.

## Layout

| Service | Host | What it does | Secrets it holds |
|---|---|---|---|
| Web | Vercel (static) | The React app. `vercel.json` rewrites `/api/*` to the API service. | none |
| `qhands-api` | Render free web service | REST API, demo routes, and the streamable-HTTP MCP endpoint (`/mcp`) on one port (`apps/mcp/src/hosted.ts`). | Role keys: owner (0), sponsor (1), agent (4), anchor (5), DEMO worker (6). HMAC secrets, state KEK, database URL. |
| `qhands-verifier` (verifier A) | Render free web service, `VERIFIER_ROLE=a` | Separate process: co-signs releases and refunds after re-reading the chain, attests on `qhands_policy`. | Role keys: policy verifier (3), verifier root A (8) only. Its own KEK and the HMAC secret it shares with the API. |
| `qhands-verifier-b` (verifier B) | Vercel serverless (`https://qhands-verifier-b.vercel.app/api`), separate account host | Co-signs a release or refund only after reading the policy decision and the attest transaction from finalized chain state itself. No database. | Verifier root B (9) only, and its own HMAC secret shared with the API. Nothing shared with verifier A. |
| `qhands-factory` | Render free web service | Prepares escrow credential payloads. One endpoint, `POST /escrow`. | Identity secrets (secret file `identity.json`, credential numbers 20..180) and the HMAC secret it shares with the API. |
| `qhands-db` | Render free Postgres | Factory index, nonces and daily counters; encrypted state files of the API and the verifier. | n/a |

The seed is never uploaded. Roles are passed as `QHANDS_CRED_KEY_<n>` (signing key) and `QHANDS_CRED_ADDR_<n>` (public address). With `QHANDS_HOSTED=1` the code refuses to touch a seed at all (`hd()` throws), so a missing key is an error, not a silent fallback.

## The escrow factory

- The factory holds the identity-level secrets: `idCredSec`, `prfKey`, the signature blinding randomness, the attribute commitment randomness and the identity object. They are not the seed and cannot derive any signing key. **Identity secrets sit on one isolated testnet service; a leak allows creating testnet accounts on that identity, not moving funds.**
- `POST /escrow` has two operations. `reserve {taskId}` hands out one credential index per task (idempotent) and returns the escrow address. `prepare {taskId, credNumber, publicKeys}` returns the credential-deployment payload for the 4 public keys. The factory never signs or sends a transaction; the four escrow keys sign the digest on their own sides and the API submits the deployment.
- Authentication: HMAC-SHA256 over method, path, timestamp and body hash, shared only with the API. A timestamp more than 60 s off is refused. Every request body carries a random nonce, accepted once and remembered in Postgres (replays are refused, also after a restart).
- Limits: 40 reservations a day (one atomic upsert in Postgres) and credential indexes only up to 180 (of 0..200). Beyond either limit the factory answers 429 or 409 with a plain message.
- The index lives in Postgres, not on disk: `cred_number` is the primary key and `task_id` is unique, so two escrows can never share an index, also when two calls run at the same time. Indexes used by earlier runs are loaded from `FACTORY_USED_INDEXES` at start and skipped; an index whose account already exists on chain is marked taken and skipped.
- The API checks every payload the factory returns (`verifyEscrowPayload`): exactly the requested keys in the right order (custody v3, every new task: four keys {worker, worker B, verifier A, verifier B}, threshold 4, no hirer key; custody v2: five keys, threshold 4; custody v1: four keys, threshold 3), the reserved address. The agent, worker and verifier check it again before they sign. A compromised factory therefore cannot get a signature on a different account.

## State and free-tier limits

- Render free web services sleep after 15 minutes idle; the first request after that can take about a minute. The API client retries the factory for that reason.
- Render free services have no persistent disk. The API and the verifier keep their state files in Postgres (`qh_state`): the SQLite task book, the proof and history keys, the sponsor ledger, the verifier's encrypted key file and its first-decision record. Each file is encrypted with AES-256-GCM (key from the environment, the file name as associated data), written only when it changed, restored before the service starts. This is a snapshot store for one running instance, flushed within seconds of a change and on shutdown; it is not a multi-writer database.
- **The free Postgres expires on 2027-01-03 (Render shows `expiresAt 2027-01-03T01:13Z`).** After that date the hosted state is gone and the services must be recreated. Recorded evidence, proofs you saved, and every on-chain transaction stay valid.
- `/demo/run` is limited to 30 runs a day (`QHANDS_DEMO_PER_DAY`; each run uses one escrow credential slot) (counted in the task book, so it survives sleeps).

## Operating it

- `pnpm tsx scripts/deploy-render.ts` creates the three services from this repository (autoDeploy off) and sends each its secrets straight to Render's API; nothing is printed or written to disk. `--deploy` triggers a deploy of all three.
- `pnpm check:live` re-runs the machine-checkable claims against the hosted services and the chain and prints PASS, FAIL or UNKNOWN per claim (UNKNOWN = the hosted dependency answered 429 or 5xx).
- `pnpm tsx scripts/hosted-smoke.ts` rehearses the factory path locally (in-process Postgres, no cloud).
- `render.yaml` documents the same layout as a Blueprint (secrets are `sync: false`).
