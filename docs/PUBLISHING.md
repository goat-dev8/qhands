# Publishing

What is published, and what is not (checked against the registries on 6 Dec 2026).

| Thing | Name | Version | State |
|---|---|---|---|
| MCP Registry entry | `io.github.goat-dev8/qhands` | **0.1.2** (latest) | published; remote streamable HTTP `https://qhands-api.onrender.com/mcp` plus the npm package below. Manifest: [`server.json`](../server.json) |
| npm stdio bridge | [`qhands`](https://www.npmjs.com/package/qhands) | **0.1.0** | published; `npx -y qhands`; source in [`packages/qhands-mcp-bridge`](../packages/qhands-mcp-bridge); `qhands-mcp` is an alias binary |
| Verification CLI | [`qhands-verify`](https://www.npmjs.com/package/qhands-verify) | 0.1.0 on npm; 0.1.1 in the repo | **0.1.0 published on npm** (6 Dec 2026); it checks custody v1 and v2 escrows only. **0.1.1 adds custody v3 to `escrow` (`--custody v3`) and is not published yet.** Built from [`packages/verify`](../packages/verify) with `pnpm build:verify`; the bundle holds no key, seed or configuration code (a test checks it) |
| GitHub Action | [`goat-dev8/qhands-verify-action`](https://github.com/goat-dev8/qhands-verify-action) | v1.0.0 (`@v1`) | **public repository with a release**; **listed on the GitHub Marketplace** as [QHands Verify](https://github.com/marketplace/actions/qhands-verify) (checked 6 Dec 2026, HTTP 200). A copy lives in [`.github/actions/qhands-verify-day`](../.github/actions/qhands-verify-day) |
| `@qhands/mcp` | workspace code | n/a | **not published**, no registry entry |

Why two version numbers: the registry entry version (0.1.2) numbers the registry manifest; the npm package version (0.1.0) numbers the bridge code. `server.json` lists the npm package `qhands` at **0.1.0**, which is what npm serves. A test (`apps/mcp/test/server-json.test.ts`) keeps `server.json`, the bridge `package.json` and `mcpName` consistent.

Publish an MCP Registry change with `mcp-publisher login github` then `mcp-publisher publish` (bump `version` each time). Check: `curl "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.goat-dev8/qhands"`.

Testnet only. No secrets are stored in either listing.
