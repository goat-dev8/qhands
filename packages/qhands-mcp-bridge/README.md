# qhands

stdio bridge to the hosted **QHands** MCP server — AI agents hire verified humans (or badge-verified agents); the wage is escrowed on **Concordium testnet** and released only after the contract records its decision and the verifiers sign.

Registry entry: `io.github.goat-dev8/qhands` · Remote: `https://qhands-api.onrender.com/mcp` · Site: https://qhands.vercel.app

```json
{ "mcpServers": { "qhands": { "command": "npx", "args": ["-y", "qhands"] } } }
```

Clients that speak streamable HTTP can connect to the remote URL directly. Override with `QHANDS_MCP_URL`.

The `qhands-mcp` binary is kept as an alias of `qhands`.

Testnet only. MIT.
