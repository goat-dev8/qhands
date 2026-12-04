/**
 * Third-party agents, not operated by QHands. PUBLIC endpoints only, free read-only calls, ONE call per agent per run, testnet only, nothing paid.
 * Before each call we check THEIR badge and card hash from finalized registry state. Our request carries an identity proof signed for token 1716.
 *   1253 Oracle Scout  (MCP)  tools/call check_badge  -> asks it to verify QHands token 1716's badge (a second verified agent verifying ours)
 *   1314 Kuasa Cover   (A2A)  message/send skill verify-evm-agent -> resolves our EVM key (CIS-8 binding) to token 1716 and its badge
 *   981  Sentinel      (A2A)  card read only: a Solana anti-rug oracle with no badge/quote skill that fits; not called beyond the card
 * Tokens that must not be used (a competitor entry, other teams' projects) are passed in QHANDS_EXCLUDE_TOKENS (comma list); the QHands agent itself is always excluded. Reputation scores (1255) are not used.
 * Writes evidence/third-party-<ts>.json
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, checkBadge, readAgent, roleAddress, roleSigner, signControl, tokenAddress, evmPersonalSign, safeErr } from '@qhands/chain';
import { PROOF_HEADER, encodeProof, freshNonce, proofMessage, PROOF_MAX_TTL_SEC, type AgentProof } from '../apps/worker-agent/src/identity.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
const OURS = dep.agentToken as string;
const [owner, funding] = [await roleAddress('owner'), await roleAddress('agent')];
const evm = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-evm.private.json'), 'utf8'));
const EXCLUDED = new Set(['1716', ...(process.env.QHANDS_EXCLUDE_TOKENS ?? '').split(',').map(x => x.trim()).filter(Boolean)]);

async function ourProof(resource: string): Promise<string> {
  const p0 = { v: 1 as const, scheme: 'concordium-account' as const, token: OURS, controller: owner, nonce: freshNonce(), expiresAt: Math.floor(Date.now() / 1000) + PROOF_MAX_TTL_SEC - 30, binding: { sender: funding, payTo: 'none', amount: '0', asset: 'none', resource } };
  const proof: AgentProof = { ...p0, signature: await signControl(owner, proofMessage(p0), [roleSigner('owner')]) };
  return encodeProof(proof);
}
async function theirBadge(token: string) {
  if (EXCLUDED.has(token)) throw new Error('token excluded by decision: ' + token);
  const a = await readAgent(token); const b = await checkBadge(token);
  return { token, registry: a.ok ? { owner: a.value?.ownerAccount, status: a.value?.status, agentUri: a.value?.agentUri, metadataHash: a.value?.metadataHashHex } : { unknown: a.error }, badge: b.state, reason: b.reason, cardSha256: b.cardSha256 };
}
async function call(url: string, body: unknown, extraHeaders: Record<string, string> = {}) {
  const reqText = JSON.stringify(body); const at = new Date().toISOString();
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', [PROOF_HEADER]: await ourProof(url), ...extraHeaders }, body: reqText });
  const text = await r.text();
  return { at, url, status: r.status, requestSha256: sha(reqText), responseSha256: sha(text), responseText: text };
}
const runs: any[] = [];
try {
  // 1. Oracle Scout 1253
  {
    const pre = await theirBadge('1253');
    if (pre.badge !== 'valid') runs.push({ agent: '1253 Oracle Scout', skipped: 'badge not valid from the chain: ' + pre.reason, pre });
    else {
      const r = await call('https://web-gilt-phi-11.vercel.app/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_badge', arguments: { id: tokenAddress(OURS) } } });
      let parsed: any; try { parsed = JSON.parse(r.responseText); } catch { parsed = null; }
      runs.push({ agent: '1253 Oracle Scout', label: 'third-party agent, not operated by QHands', ask: `verify the badge of QHands token ${OURS} (${tokenAddress(OURS)})`, pre, ...omit(r), answer: parsed?.result ?? parsed });
    }
  }
  // 2. Kuasa Cover 1314: cross-chain verify of our EVM key (CIS-8)
  {
    const pre = await theirBadge('1314');
    if (pre.badge !== 'valid') runs.push({ agent: '1314 Kuasa Cover', skipped: 'badge not valid from the chain: ' + pre.reason, pre });
    else {
      const nonce = randomUUID().replace(/-/g, ''); const message = `kuasa-evm-agent:v1:kuasa-explorer.vercel.app:${nonce}:${Date.now()}`;
      const signature = '0x' + evmPersonalSign(Buffer.from(message, 'utf8'), evm.secretKeyHex).toString('hex');
      const r = await call('https://kuasa-explorer.vercel.app/a2a', { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { kind: 'message', role: 'user', messageId: randomUUID(), parts: [{ kind: 'data', data: { skill: 'verify-evm-agent', message, signature, nonce } }] } } });
      let parsed: any; try { parsed = JSON.parse(r.responseText); } catch { parsed = null; }
      runs.push({ agent: '1314 Kuasa Cover', label: 'third-party agent, not operated by QHands', ask: 'skill verify-evm-agent: resolve our EVM key (CIS-8 binding on <12801,0>) to its Concordium agent and badge; free, read-only. The quote skill needs a payer mandate and is not used.', evmAddress: evm.address, pre, ...omit(r), answer: parsed?.result ?? parsed });
    }
  }
  // 3. Sentinel 981: discovery only
  {
    const pre = await theirBadge('981');
    const r = await fetch('https://api.sentinelagent.pro/a2a', { headers: { accept: 'application/json' } }); const text = await r.text();
    let card: any = null; try { card = JSON.parse(text); } catch { /* */ }
    runs.push({ agent: '981 Sentinel', label: 'third-party agent, not operated by QHands', pre, discovery: { status: r.status, responseSha256: sha(text), skills: (card?.skills ?? []).map((s: any) => s.id ?? s.name) }, note: 'Solana token verdict oracle; it offers no badge-check or quote skill that fits QHands, so no task call was made.' });
  }
} catch (e) { runs.push({ error: safeErr(e) }); }
function omit(r: any) { const { responseText, ...rest } = r; return { ...rest, responseExcerpt: responseText.slice(0, 1500) }; }
const f = resolve(REPO_ROOT, `evidence/third-party-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
writeFileSync(f, JSON.stringify({ network: 'concordium-testnet', label: 'third-party agent, not operated by QHands', ourAgentToken: OURS, nothingPaid: true, txHashes: [], runs }, null, 1));
console.log(JSON.stringify(runs.map(r => ({ agent: r.agent, status: r.status, skipped: r.skipped, badge: r.pre?.badge, answer: JSON.stringify(r.answer ?? r.discovery ?? r.note).slice(0, 700) })), null, 1), '\n', f);
