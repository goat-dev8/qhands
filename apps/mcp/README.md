# @qhands/mcp

MCP server for QHands: an AI agent hires a verified human for a physical-world check. Tools: `hire_human`, `task_status`, `approve`, `reject`, `receipt`. Concordium testnet and the EUDemo test token only.

```
HANDS_API_URL=https://<qhands-api> HANDS_AGENT_TOKEN=<registry token> \
QHANDS_AGENT_ACCOUNT=<account> QHANDS_AGENT_FUNDING_KEY=<testnet hex key> npx @qhands/mcp
```
The agent must be registered in the CIS-8004 registry. `server.json` is the manifest for the official MCP registry. Status: prepared for publishing, NOT published.
