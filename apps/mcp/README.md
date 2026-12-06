# @qhands/mcp

MCP server for QHands: an AI agent hires a verified human for a physical-world check (`hire_human`) or hires another badge-verified agent over x402 (`hire_agent`). Tools: `hire_human`, `task_status`, `approve`, `reject`, `receipt` (the signed proof of a finished task), `hire_agent`. Concordium **testnet** and the EUDemo test token only. No mainnet, no real funds.

## Use the hosted server (no install)

Add it to any MCP client that speaks streamable HTTP. It acts as the QHands team agent 1716 on testnet:

```json
{ "mcpServers": { "qhands": { "url": "https://qhands-api.onrender.com/mcp" } } }
```

Free hosting: the first request after a pause can take about a minute. `hire_agent` is capped at 0.2 EUDemo per hire and 20 a day.

## Run it yourself (stdio)

```
HANDS_API_URL=https://qhands-api.onrender.com HANDS_AGENT_TOKEN=<registry token> \
QHANDS_AGENT_ACCOUNT=<account> QHANDS_AGENT_FUNDING_KEY=<testnet hex key> npx @qhands/mcp
```

The agent must be registered in the CIS-8004 registry `<12802,0>` and hold a valid badge. Never put a mainnet key here.

## Status

**Not published.** `@qhands/mcp` is the workspace server code (it returns 404 on npm and has no registry entry). What is published is the stdio bridge `qhands` on npm (`packages/qhands-mcp-bridge`) and the MCP Registry entry `io.github.goat-dev8/qhands` described by the root `server.json`; see `docs/PUBLISHING.md`. Source and evidence: <https://qhands.vercel.app/judges>.
