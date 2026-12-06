import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { HandsHttp } from '@qhands/api';

type Check = { id: string; title: string; status: string; detail: string };
type VerdictBody = { verdict: 'PAY' | 'HOLD' | 'BLOCK'; checks: Check[]; reasons: string[]; coverage: { not_checked: { id: string; reason: string }[]; outOfScope: string[] }; subject: { agentToken: string; taskId?: string } };

/** hire_verdict: the free, no-wallet verdict of the QHands API as an MCP tool. It only reads; it never moves money. */
export function renderVerdict(v: VerdictBody): string {
  const mark: Record<string, string> = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', not_checked: 'NOT CHECKED', not_applicable: 'n/a' };
  return [
    `Verdict: ${v.verdict} (agent ${v.subject.agentToken}${v.subject.taskId ? `, task ${v.subject.taskId}` : ''}, Concordium testnet)`,
    ...v.checks.map(c => `- ${mark[c.status] ?? c.status}  ${c.title}: ${c.detail}`),
    v.coverage.not_checked.length ? `Not checked: ${v.coverage.not_checked.map(n => n.id).join(', ')}. A check that could not run is never a pass.` : 'Every applicable check ran.',
    `Not covered by any verdict: ${v.coverage.outOfScope.join(' ')}`,
  ].join('\n');
}

export function registerVerdictTool(server: McpServer, http: Pick<HandsHttp, 'get'>) {
  server.registerTool('hire_verdict', {
    title: 'Free hire verdict (PAY / HOLD / BLOCK)',
    description: 'Before you hire or pay an agent or a worker: a free, read-only verdict with six checks (official badge check, card hash vs on-chain hash, payee binding, worker credential, owner proof, contract decision), a list of what was not checked, and plain reasons. Fails closed: anything that could not be checked yields HOLD, never PAY. Give an agent (registry token id or badge address) or a QHands task id. Testnet only.',
    inputSchema: { agent: z.string().max(80).optional().describe('Registry token id (for example 1716) or the badge address (for example JyP9XHSN14FyNf5JMmunJ)'), task_id: z.string().max(40).optional().describe('A QHands task id such as T-f73e0c2780') },
  }, async a => {
    if (!a.agent && !a.task_id) return { content: [{ type: 'text' as const, text: 'Give agent or task_id.' }], isError: true };
    try {
      const qs = a.task_id ? `task=${encodeURIComponent(a.task_id)}` : `agent=${encodeURIComponent(a.agent!)}`;
      const v = await http.get<VerdictBody>(`/verdict?${qs}`);
      return { content: [{ type: 'text' as const, text: renderVerdict(v) }], structuredContent: v as unknown as Record<string, unknown> };
    } catch (e) { return { content: [{ type: 'text' as const, text: `HOLD: the verdict could not be built (${e instanceof Error ? e.message : String(e)}). Nothing was decided; do not pay on this.` }], isError: true }; }
  });
}
