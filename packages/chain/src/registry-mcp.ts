import { readAgent, checkBadge, tokenAddress, type AgentRecord, type BadgeReport } from './registry.js';
import { safeErr } from './redact.js';

/** Concordium's hosted registry MCP. A convenience, not an authority (their own words): the chain read below decides. */
export const REGISTRY_MCP_URL = process.env.QHANDS_REGISTRY_MCP ?? 'https://agent-registry-mcp.concordium.com/mcp';

export type McpCaller = (tool: string, args: Record<string, unknown>) => Promise<any>;

/** One JSON-RPC tools/call with network=testnet always passed. 429 and 5xx are "unavailable", never "invalid". */
export const callRegistryMcp: McpCaller = async (tool, args) => {
  const r = await fetch(REGISTRY_MCP_URL, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: { ...args, network: 'testnet' } } }), signal: AbortSignal.timeout(15_000) });
  if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`registry MCP answered HTTP ${r.status}`), { unavailable: true });
  const j: any = await r.json();
  if (j.result?.isError) throw new Error(String(j.result.content?.[0]?.text ?? 'registry MCP error').slice(0, 200));
  return JSON.parse(j.result.content[0].text);
};

export interface WhoIsBehind {
  token: string;
  /** ONE call to the hosted registry MCP (check_badge). Convenience: it can be down, rate-limited or wrong. */
  convenience: { source: string; state: 'valid' | 'invalid' | 'unavailable'; ownerAccount: string | null; detail: string };
  /** Re-read from finalized chain state (the registry contract's agentOf, last finalized block) and the card hash. This decides. */
  authority: { source: string; state: BadgeReport['state']; reason: string; ownerAccount: string | null; status: string | null; paymentWallet: string | null; cardHashMatchesChain: boolean | null; pqKeyHash: string | null; registeredAt: string | null };
  /** the owner according to the chain equals the owner the hosted service reported (null when the hosted service was unavailable) */
  ownerAgrees: boolean | null;
}

export async function whoIsBehind(token: string, o: { mcp?: McpCaller; read?: (t: string) => Promise<{ report: BadgeReport; agent: AgentRecord | null }>; pqKeyMetadataKey?: string } = {}): Promise<WhoIsBehind> {
  const mcp = o.mcp ?? callRegistryMcp;
  const conv = await mcp('check_badge', { id: tokenAddress(token) }).then(
    (j): WhoIsBehind['convenience'] => ({ source: 'Concordium registry MCP (hosted, convenience)', state: j.badge_valid ? 'valid' : 'invalid', ownerAccount: j.on_chain?.owner_account ?? null, detail: j.badge_valid ? 'badge_valid' : (j.issues ?? []).map((i: any) => i.message).join('; ').slice(0, 160) }),
    (e): WhoIsBehind['convenience'] => ({ source: 'Concordium registry MCP (hosted, convenience)', state: 'unavailable', ownerAccount: null, detail: safeErr(e).slice(0, 160) }),
  );
  const read = o.read ?? (async t => { const report = await checkBadge(t, { pqKeyMetadataKey: o.pqKeyMetadataKey }); const a = await readAgent(t); return { report, agent: a.ok ? a.value : null }; });
  const { report, agent } = await read(token);
  const authority: WhoIsBehind['authority'] = {
    source: 'registry contract <12802,0>, last finalized block, plus the card hash (authority)', state: report.state, reason: report.reason,
    ownerAccount: agent?.ownerAccount ?? null, status: agent?.status ?? null, paymentWallet: agent?.agentWallet ?? null,
    cardHashMatchesChain: report.checks.hashMatchesChain, pqKeyHash: report.pqKeyHash, registeredAt: agent?.registeredAt ?? null,
  };
  return { token, convenience: conv, authority, ownerAgrees: conv.ownerAccount && authority.ownerAccount ? conv.ownerAccount === authority.ownerAccount : null };
}
