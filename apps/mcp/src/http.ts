import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ROLE_CRED, IDENTITY, signDigestHex, addressForCredNumber, accountKeyHex } from '@qhands/chain';
import { AgentSide, HandsHttp } from '@qhands/api';
import { createMcpServer } from './server.js';

/** Streamable HTTP entry. One MCP session per client; every session shares the same agent identity (this process is one agent). */
/** The request handler alone, so the hosted service can mount /mcp next to the REST API on one port. */
export function createMcpHandler(o: { agent: AgentSide; http: HandsHttp } & Partial<Pick<Parameters<typeof createMcpServer>[0], 'a2a' | 'consent'>>) {
  const sessions = new Map<string, { transport: StreamableHTTPServerTransport; stop: () => void; close: () => Promise<void> }>();
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      if (!req.url?.startsWith('/mcp')) { res.writeHead(404).end('not found'); return; }
      const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
      let body: unknown; try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined; } catch { res.writeHead(400).end('bad json'); return; }
      const sid = req.headers['mcp-session-id'] as string | undefined;
      let sess = sid ? sessions.get(sid) : undefined;
      if (!sess) {
        if (sid || req.method !== 'POST') { res.writeHead(404).end('unknown session'); return; }
        const { server, stopDrivers } = createMcpServer({ agent: o.agent, http: o.http, a2a: o.a2a, consent: o.consent });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: id => { sessions.set(id, sess!); } });
        sess = { transport, stop: stopDrivers, close: () => server.close() };
        transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); stopDrivers(); };
        await server.connect(transport);
      }
      await sess.transport.handleRequest(req, res, body);
    } catch (e) { if (!res.headersSent) res.writeHead(500).end('error'); }
  };
  const closeSessions = async () => { for (const s of sessions.values()) { s.stop(); await s.close().catch(() => undefined); } sessions.clear(); };
  return { handler, close: closeSessions };
}

export async function startMcpHttp(o: { port: number; agent: AgentSide; http: HandsHttp }) {
  const h = createMcpHandler(o);
  const srv = createServer(h.handler);
  await new Promise<void>(r => srv.listen(o.port, process.env.HOST ?? '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/mcp`, port, close: async () => { await h.close(); await new Promise<void>(r => { srv.close(() => r()); srv.closeAllConnections?.(); }); } };
}

if (process.argv[1]?.endsWith('http.ts')) {
  const token = process.env.HANDS_AGENT_TOKEN; if (!token) { console.error('HANDS_AGENT_TOKEN is required'); process.exit(2); }
  const cred = Number(process.env.HANDS_AGENT_CRED ?? ROLE_CRED.agent);
  const account = (await addressForCredNumber(IDENTITY, cred)).address; const key = accountKeyHex(IDENTITY, cred);
  const http = new HandsHttp(process.env.HANDS_API_URL ?? 'http://127.0.0.1:8787');
  const agent = new AgentSide(http, { agentToken: token, agentAccount: account, signFunding: d => signDigestHex(d, key) });
  const r = await startMcpHttp({ port: Number(process.env.MCP_PORT ?? 8788), agent, http });
  console.log('hands MCP (streamable HTTP) at ' + r.url);
}
