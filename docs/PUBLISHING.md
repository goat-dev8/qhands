# Publishing

- **MCP Registry:** `io.github.goat-dev8/qhands` — remote streamable-HTTP `https://qhands-api.onrender.com/mcp`. Manifest: [`server.json`](../server.json). Publish with `mcp-publisher login github -token <PAT>` then `mcp-publisher publish` (bump `version` each time). Check: `curl "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.goat-dev8/qhands"`.
- **npm:** [`qhands-mcp`](https://www.npmjs.com/package/qhands-mcp) — stdio bridge in [`packages/qhands-mcp-bridge`](../packages/qhands-mcp-bridge). `npx -y qhands-mcp`. `package.json` carries `mcpName` so the registry can verify ownership.

Testnet only. No secrets are stored in either listing.
