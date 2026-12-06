# Publishing

What is published, and what is not (checked against the registries on 6 Dec 2026).

| Thing | Name | Version | State |
|---|---|---|---|
| MCP Registry entry | `io.github.goat-dev8/qhands` | **0.1.2** (latest) | published; remote streamable HTTP `https://qhands-api.onrender.com/mcp` plus the npm package below. Manifest: [`server.json`](../server.json) |
| npm stdio bridge | [`qhands`](https://www.npmjs.com/package/qhands) | **0.1.0** | published; `npx -y qhands`; source in [`packages/qhands-mcp-bridge`](../packages/qhands-mcp-bridge); `qhands-mcp` is an alias binary |
| Verification CLI | `@qhands/verify` | 0.1.0 | **not published** (npm answers 404). Prepared in [`packages/verify`](../packages/verify), bundled with `pnpm build:verify` |
| GitHub Action | `qhands-verify-day` | n/a | **not published** to the Marketplace; used from this repository ([`.github/actions/qhands-verify-day`](../.github/actions/qhands-verify-day)) |
| `@qhands/mcp` | workspace code | n/a | **not published**, no registry entry |

Why two version numbers: the registry entry version (0.1.2) numbers the registry manifest; the npm package version (0.1.0) numbers the bridge code. `server.json` lists the npm package `qhands` at **0.1.0**, which is what npm serves. A test (`apps/mcp/test/server-json.test.ts`) keeps `server.json`, the bridge `package.json` and `mcpName` consistent.

Publish an MCP Registry change with `mcp-publisher login github` then `mcp-publisher publish` (bump `version` each time). Check: `curl "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.goat-dev8/qhands"`.

Testnet only. No secrets are stored in either listing.
