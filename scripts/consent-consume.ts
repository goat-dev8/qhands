/**
 * Consumes the owner's wallet consent (runs/consent-blob.json) through the HOSTED MCP hire_human for exactly the bound question, then proves a replay and a no-consent over-cap hire are refused.
 * Prints only public facts (task id, statuses). The blob is read from a file and never printed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const blob = JSON.parse(readFileSync('/workspace/qhands-kit/runs/consent-blob.json', 'utf8'));
const q = JSON.parse(readFileSync('/workspace/qhands-kit/runs/consent-question.json', 'utf8'));
const c = new Client({ name: 'consent-consume', version: '1' });
await c.connect(new StreamableHTTPClientTransport(new URL('https://qhands-api.onrender.com/mcp')));
const args = { question: 'Is the bakery on Elmegade open now? Photo of its door.', place: { lat: 55.6931, lon: 12.5498, label: 'Bakery Elmegade' }, radius_m: 300, wage_eudemo: 2, deadline_minutes: 1440, deadline_iso: q.deadline };
const call = async (extra: object) => { const r: any = await c.callTool({ name: 'hire_human', arguments: { ...args, ...extra } }); return { isError: !!r.isError, text: String(r.content?.[0]?.text ?? '').slice(0, 700), sc: r.structuredContent }; };
const out: any = { startedAt: new Date().toISOString() };
const hired = await call({ consent_wallet: blob }); out.hire = { isError: hired.isError, taskId: hired.sc?.taskId ?? null, status: hired.sc?.status ?? null, text: hired.isError ? hired.text : hired.text.slice(0, 300) };
console.log('hire', JSON.stringify(out.hire));
const replay = await call({ consent_wallet: blob }); out.replay = { isError: replay.isError, taskId: replay.sc?.taskId ?? null, text: replay.text.slice(0, 250) }; console.log('replay', JSON.stringify(out.replay));
const none = await call({}); out.noConsent = { isError: none.isError, consentRequired: none.sc?.consent_required === true, taskId: none.sc?.taskId ?? null, text: none.text.slice(0, 200) }; console.log('noConsent', JSON.stringify(out.noConsent));
writeFileSync('/workspace/qhands-kit/runs/consent-consume-result.json', JSON.stringify(out, null, 1), { mode: 0o600 });
await c.close();
