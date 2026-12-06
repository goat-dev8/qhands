# qhands-verify-day (GitHub Action)

Re-verifies a QHands daily history root, and optionally one task's receipts, against Concordium **testnet**. Testnet only; EUDemo is a test token.

```yaml
on: { schedule: [{ cron: '15 1 * * *' }] }
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: goat-dev8/qhands/.github/actions/qhands-verify-day@main
        with:
          api-url: https://qhands-api.onrender.com
          history-key-sha256: <pinned sha256 of the SLH-DSA history key, from /history/<date> historyKeySha256>
          task: T-35c9f4f4d8   # optional
```

The job fails when the daily root, any seal, the chain link or the Concordium anchor does not verify. A day that was never closed answers `no_day_root` and the job reports an error: the history scheduler closes a day after 00:00 UTC.

**Status.** This action lives inside the QHands repository and is **not published to the GitHub Marketplace**. It does not need npm: by default it builds the CLI (`packages/verify`) from the QHands source. The CLI (`@qhands/verify`) is **not published to npm**; set `cli-package` once it is.
