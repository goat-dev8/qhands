# qhands-verify-day (GitHub Action, prepared, not published)

```yaml
on: { schedule: [{ cron: '15 1 * * *' }] }
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: <owner>/qhands/.github/actions/qhands-verify-day@v0
        with: { api-url: https://<qhands-api>, history-key-sha256: <pinned> }
```
The job fails when the daily root, any seal, the chain link or the Concordium anchor does not verify.
