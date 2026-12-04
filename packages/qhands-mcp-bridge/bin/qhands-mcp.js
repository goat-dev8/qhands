#!/usr/bin/env node
// stdio <-> streamable-HTTP bridge to the hosted QHands MCP server (Concordium testnet only).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = new URL(process.env.QHANDS_MCP_URL || "https://qhands-api.onrender.com/mcp");
const local = new StdioServerTransport();
const remote = new StreamableHTTPClientTransport(url);
const fail = (e) => { process.stderr.write(`qhands-mcp: ${e?.message || e}\n`); };
let q = Promise.resolve();
local.onmessage = (m) => { q = q.then(() => remote.send(m)).catch(fail); };
remote.onmessage = (m) => local.send(m).catch(fail);
local.onerror = remote.onerror = fail;
local.onclose = () => remote.close().finally(() => process.exit(0));
remote.onclose = () => local.close().finally(() => process.exit(0));
await remote.start();
await local.start();
