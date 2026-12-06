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

**Status.** The CLI is published on npm as [`qhands-verify`](https://www.npmjs.com/package/qhands-verify) (0.1.1), and the action runs it by default (`cli-package: qhands-verify@0.1.1`). Set `cli-package: ''` to build the CLI from this repository instead. A standalone copy of this action is at [goat-dev8/qhands-verify-action](https://github.com/goat-dev8/qhands-verify-action).
