# Daily history roots: why two anchored roots are not served, and how roots are kept now

**What was claimed.** The README said daily roots for 2026-12-02 and 2026-12-03 were anchored. They were: `scripts/q3-live.ts` built two roots over labelled self-test seals in a **local** database (`data/gowe/q3-selftest-*`, git-ignored), signed them with a local SLH-DSA key and anchored `QH1R` + record hash on testnet.

**Why the live API answered `no_day_root`.** The hosted API never held those roots. They were written to the local script's database and local key, not to the hosted database, and the local files were not kept. The chain only stores the 36-byte memo (`QH1R` + record hash), so the record, the seals and the signature cannot be rebuilt from it. Separately, on the hosted API closing a day was a manual, arbiter-only `POST /history/<date>/close` that nobody ran, so `GET /history` listed days 2026-12-04 and 2026-12-05 with seals and no roots. It was not a database loss on redeploy: the hosted state (`hands.db`, encrypted, in Postgres through `StateSync`) restores correctly.

**What changed.**
1. A scheduler in the hosted API (`apps/api/src/history-scheduler.ts`) closes every finished UTC day that has Q-Seals, oldest first, anchors it, links it to the previous anchored day, and flushes state to Postgres. Today is never closed. It retries an anchor that failed earlier.
2. `GET /history/<date>/proof/<sealId>` returns a per-record Merkle inclusion proof (RFC 6962 shape) with the signed root and anchor; `qhands-verify seal` re-checks it.
3. A closed day can be exported into the repository (`pnpm history:export`, files `evidence/history/day-<date>.json`). The API serves such a file when its database does not know the day (`source: "repository-archive"`), so a reset free-tier database does not erase a published root. These files are data, not trust: `qhands-verify day <date> --file ... --chain` re-checks everything.
4. The free Postgres database expires after 30 days (see `render.yaml`); export before it does.

**What stays unrecoverable.** The two self-test roots of 2026-12-02 and 2026-12-03 exist only as anchors. They are not claimed as served history.

**Exported day bundles (6 Dec 2026).** `evidence/history/day-2026-12-04.json` (114 seals, anchor `1b0c9166…`) and `evidence/history/day-2026-12-05.json` (55 seals, anchor `ef525a55…`) were exported with `pnpm history:export` from the hosted API. Each one was re-checked with `node packages/verify/dist/cli.js day <date> --file evidence/history/day-<date>.json --chain` and printed DAY VERIFIED (signature, Merkle root, every ML-DSA-65 seal, previous-day link and the Concordium RegisterData anchor). The API's archive loader (`archivedDay`) serves both files as `source: "repository-archive"` when its database does not know the day. 6 Dec is not exported: today is not closed until its UTC day ends.
