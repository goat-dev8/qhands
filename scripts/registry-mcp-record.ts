/**
 * Records one JSON-RPC `tools/call check_badge` to Concordium's hosted registry MCP per token, with network=testnet,
 * exactly as the app sends it (packages/chain/src/registry-mcp.ts), and writes request + raw response to docs/evidence.
 *   pnpm tsx scripts/registry-mcp-record.ts 1716 1722
 */
import { writeFileSync } from 'node:fs';
import { REGISTRY_MCP_URL, tokenAddress } from '@qhands/chain';

const tokens = process.argv.slice(2).length ? process.argv.slice(2) : ['1716', '1722'];
const calls = [];
for (const token of tokens) {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_badge', arguments: { id: tokenAddress(token), network: 'testnet' } } };
  const at = new Date().toISOString();
  const r = await fetch(REGISTRY_MCP_URL, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const raw = await r.text();
  let parsed: unknown = null; try { const j = JSON.parse(raw); parsed = JSON.parse(j.result.content[0].text); } catch { /* keep raw */ }
  calls.push({ token, at, url: REGISTRY_MCP_URL, request: body, httpStatus: r.status, response: raw, parsedResult: parsed });
  console.log(token, r.status, (parsed as any)?.badge_valid);
}
const file = `docs/evidence/registry-mcp-check-badge-${new Date().toISOString().slice(0, 10)}.json`;
writeFileSync(file, JSON.stringify({ what: 'JSON-RPC tools/call check_badge to the hosted Concordium registry MCP, network=testnet, the same call packages/chain/src/registry-mcp.ts makes for who_is_behind', calls }, null, 2) + '\n');
console.log('wrote', file);
