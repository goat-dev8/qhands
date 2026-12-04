import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AgentSide, ApiError, HandsHttp } from '@qhands/api';
import { describeTask, eudemoToMicro, sniffImageMime, type TaskLike } from './format.js';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
const text = (t: string, structured?: Record<string, unknown>, isError = false) => ({ content: [{ type: 'text' as const, text: t }] as Content[], ...(structured ? { structuredContent: structured } : {}), ...(isError ? { isError: true } : {}) });

const errText = (e: unknown): string => {
  if (e instanceof ApiError) {
    const b = e.body ?? {};
    if (b.error === 'registry_unknown') return `Cannot post right now: the agent registry could not be read, so your badge cannot be confirmed. This is NOT a rejection. Retry in about ${b.retryAfterSec ?? 20} seconds. Nothing was posted. (${b.reason ?? ''})`;
    if (b.error === 'agent_badge_invalid') return `Cannot post: this agent has no valid Concordium badge. ${b.message}`;
    return `${b.error ?? 'error'}: ${b.message ?? e.message}`;
  }
  return e instanceof Error ? e.message : String(e);
};

export interface McpDeps { agent: AgentSide; http: HandsHttp; pollMs?: number; releaseWaitMs?: number }

/**
 * The Hands MCP server. Any MCP agent can hire a verified human through seven tools.
 * The server holds the agent's escrow key and KEM key, signs only verified requests, and decrypts proofs locally.
 */
export function createMcpServer(d: McpDeps) {
  const pollMs = d.pollMs ?? 3000;
  const server = new McpServer({ name: 'hands', version: '0.1.0' }, { instructions: 'Hire a human nearby to check something in the physical world. The wage is locked on chain before they leave. Always show the user the explorer links. This runs on Concordium TESTNET with a test wage token.' });
  const drivers = new Map<string, NodeJS.Timeout>();
  /** What the connected MCP client declared about itself (clientInfo), plus an optional model name from the tool call. Declared, never verified. */
  const clientDecl = (model?: string) => { const ci = server.server.getClientVersion?.(); const client = ci?.name ? `${ci.name}${ci.version ? ' ' + ci.version : ''}`.slice(0, 120) : undefined; return { ...(client ? { agentClient: client } : {}), ...(model ? { agentModel: model } : {}) }; };

  /** Keeps signing the agent's part of the escrow protocol in the background while the server runs. */
  const drive = (taskId: string) => {
    if (drivers.has(taskId)) return;
    const tick = async () => {
      try {
        await d.agent.advance(taskId);
        const t = await d.agent.status(taskId);
        if (['released', 'refunded', 'cancelled'].includes(t.status)) { clearInterval(drivers.get(taskId)!); drivers.delete(taskId); }
      } catch { /* the next tick retries; errors are surfaced by task_status */ }
    };
    drivers.set(taskId, setInterval(tick, pollMs)); drivers.get(taskId)!.unref?.();
  };

  server.registerTool('hire_human', {
    title: 'Hire a human nearby',
    description: 'Post a task for a verified human worker near a place: they go there, take a photo showing a one-time nonce word, and answer your question. The wage (EUDemo test token) is locked on chain in an escrow only you, the worker and two verifier keys can move. Requires a valid Concordium agent badge.',
    inputSchema: {
      question: z.string().min(3).max(500).describe('What the human should find out or do, in one sentence'),
      place: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), label: z.string().max(120).optional() }).describe('Where, with a label such as the shop name'),
      radius_m: z.number().int().min(50).max(5000).describe('How close the worker must be when the photo is taken, in metres'),
      wage_eudemo: z.number().positive().max(10).describe('Wage in EUDemo (test token), at most 10'),
      deadline_minutes: z.number().int().min(10).max(2880).describe('Minutes from now until the deadline'),
      model: z.string().max(80).optional().describe('Optional: the name of the AI model driving this agent, recorded in the Art. 12 record as declared, not verified'),
    },
  }, async a => {
    try {
      const r = await d.agent.hire({ question: a.question, place: { ...a.place }, radiusM: a.radius_m, wageMicro: eudemoToMicro(a.wage_eudemo), deadline: new Date(Date.now() + a.deadline_minutes * 60_000).toISOString(), ...clientDecl(a.model) });
      drive(r.task.id);
      return text(describeTask(r.task as TaskLike, [`Agent badge: ${r.badge.state} (${r.badge.reason})`, `Use task_status with taskId "${r.task.id}" to follow it.`]), { taskId: r.task.id, status: r.task.status });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('task_status', {
    title: 'Task status',
    description: 'Current state of a task with explorer links. If a sealed proof has arrived, it is decrypted locally and the photo is returned so you can check it (it must show the nonce word).',
    inputSchema: { task_id: z.string().describe('The task id returned by hire_human') },
  }, async a => {
    try {
      await d.agent.advance(a.task_id);
      const t = await d.agent.status(a.task_id);
      const content: Content[] = [];
      const extra: string[] = [];
      let structured: Record<string, unknown> = { taskId: t.id, status: t.status };
      if (['proof_submitted', 'approved', 'disputed', 'released'].includes(t.status) && t.proof) {
        try {
          const o = await d.agent.openProof(a.task_id);
          const mime = sniffImageMime(o.photo);
          extra.push(`Proof (decrypted locally, never seen by the service): ${o.photo.length} bytes, sha256 ${t.proof.plaintextSha256}`, `Captured ${o.meta.capturedAt} at ${o.meta.lat.toFixed(5)}, ${o.meta.lon.toFixed(5)}, dwell ${o.meta.dwellSeconds}s. The service already checked nonce, radius, time and dwell.`);
          structured = { ...structured, proof: { bytes: o.photo.length, sha256: t.proof.plaintextSha256, capturedAt: o.meta.capturedAt } };
          if (mime) content.push({ type: 'image', data: Buffer.from(o.photo).toString('base64'), mimeType: mime });
        } catch (e) { extra.push('Proof exists but could not be opened: ' + errText(e)); }
      }
      return { content: [{ type: 'text' as const, text: describeTask(t as TaskLike, extra) }, ...content], structuredContent: structured };
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('approve', {
    title: 'Approve and pay',
    description: 'Approve the proof. The worker signature then releases the wage on chain (verifier A + verifier B + worker), a hybrid post-quantum signed receipt is created and its hash anchored on chain.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      await d.agent.approve(a.task_id);
      const deadline = Date.now() + (d.releaseWaitMs ?? 120_000);
      let t = await d.agent.status(a.task_id);
      while (t.status !== 'released' && Date.now() < deadline) { await new Promise(r => setTimeout(r, Math.min(pollMs, 1500))); t = await d.agent.status(a.task_id); }
      const note = t.status === 'released' ? ['Wage released and receipt anchored. Call receipt for the full proof.'] : ['Approved, but the worker has not signed the release yet. Call task_status later.'];
      return text(describeTask(t as TaskLike, note), { taskId: t.id, status: t.status, releaseTx: t.txs?.release?.hash ?? null, anchorTx: t.txs?.anchor?.hash ?? null });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('reject', {
    title: 'Reject the proof',
    description: 'Reject the proof with a reason. This opens a dispute: the wage stays locked and an arbiter decides. A wrongful rejection still pays the worker.',
    inputSchema: { task_id: z.string(), reason: z.string().min(3).max(500) },
  }, async a => {
    try {
      const r = await d.agent.reject(a.task_id, a.reason);
      return text(describeTask(r.task as TaskLike, [r.note]), { taskId: r.task.id, status: r.task.status });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('who_is_behind', {
    title: 'Who is behind this agent',
    description: 'Identity facts for the agent that posted a task: registry token, owner account, signer, payment wallet and badge. Read from the chain (authority) next to one call to Concordium registry MCP (convenience). No reputation score.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      const w = await d.agent.who(a.task_id);
      const lines = [`Agent #${w.agentToken ?? ''} for ${w.taskId}`, `Badge: ${w.badge?.state} (${w.badge?.reason})`,
        `Controls: identity owner ${w.controls?.identityOwner?.account ?? '-'}; signer ${w.controls?.signer?.account ?? '-'}; payment wallet ${w.controls?.paymentWallet?.account ?? '-'}`,
        `Authority (chain): ${w.authority ? JSON.stringify(w.authority).slice(0, 300) : 'not available'}`, `Convenience (registry MCP): ${w.convenience ? JSON.stringify(w.convenience).slice(0, 300) : 'not available'}`];
      return text(lines.join(String.fromCharCode(10)), { taskId: a.task_id, who: w });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('art12_record', {
    title: 'Art. 12 record',
    description: 'The logging record for one of your tasks: model as declared, who gave the task, who authorised it, decisions, payment with transaction hashes, errors, human overrides, timestamps, retention and Q-Seal ids. No personal data. Includes the lawful route to the owner; QHands cannot unmask anyone.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      const r = await d.agent.art12(a.task_id);
      return text(JSON.stringify(r, null, 1), { taskId: a.task_id, record: r });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  server.registerTool('receipt', {
    title: 'Receipt and proof',
    description: 'The public proof for a task: escrow structure, funding and release transactions with the signer set read from the chain, the hybrid receipt verification, the on-chain anchor readback and a bogus-hash control.',
    inputSchema: { task_id: z.string() },
  }, async a => {
    try {
      const p = await d.agent.proofPage(a.task_id);
      const t = await d.agent.status(a.task_id);
      const lines = [
        `Receipt for ${p.taskId} (${p.status})`,
        `Receipt signatures (Ed25519 AND ML-DSA-65): ${p.receipt ? (p.receipt.verify.ok ? 'both valid' : 'INVALID: ' + p.receipt.verify.reason) : 'no receipt yet'}`,
        `Receipt sha256: ${p.hashes.receiptSha256 ?? '-'}`,
        `On-chain anchor matches receipt hash: ${p.chain?.anchor ? p.chain.anchor.matches : 'n/a'}   Bogus-hash control rejected: ${p.chain?.bogusHashControl ? p.chain.bogusHashControl.pass : 'n/a'}`,
        `Release signer set read from the chain (key indexes): ${p.chain?.releaseSignerSet ? p.chain.releaseSignerSet.senderKeyIndexes.join(', ') : 'n/a'}  (0 agent, 1 worker, 2 verifier A, 3 verifier B)`,
        ...p.limits.map((l: string) => 'Limit: ' + l),
      ];
      return text(describeTask(t as TaskLike, lines), { taskId: p.taskId, status: p.status, receiptSha256: p.hashes.receiptSha256, anchorMatches: p.chain?.anchor?.matches ?? null });
    } catch (e) { return text(errText(e), undefined, true); }
  });

  return { server, stopDrivers: () => { for (const t of drivers.values()) clearInterval(t); drivers.clear(); } };
}
