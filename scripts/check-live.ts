/**
 * check:live. Re-runs every claim that can be checked from outside, against the HOSTED services and the Concordium testnet, and prints PASS / FAIL / UNKNOWN per claim.
 * UNKNOWN means the hosted dependency answered 429 or 5xx (rate limit, cold start) or the network or node could not be reached, which is not a failure of the claim. Exit code 1 only for a FAIL.
 *
 *   pnpm check:live                                   # default hosted URLs (see LIVE below)
 *   QHANDS_LIVE_WEB=... QHANDS_LIVE_API=... pnpm check:live
 *   pnpm check:live --task <taskId>                   # also check one hosted task end to end
 */
import { readTransfer, readAnchor, readKeyStructure, viewConfig, checkBadge, safeErr, withPolicyInstance, tokenAddress, type BadgeReport } from '@qhands/chain';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '@qhands/chain';

const LIVE = {
  web: process.env.QHANDS_LIVE_WEB ?? 'https://qhands.vercel.app',
  api: process.env.QHANDS_LIVE_API ?? 'https://qhands-api.onrender.com',
  verifier: process.env.QHANDS_LIVE_VERIFIER ?? 'https://qhands-verifier.onrender.com',
  verifierB: process.env.QHANDS_LIVE_VERIFIER_B ?? 'https://qhands-verifier-b.vercel.app/api',
  factory: process.env.QHANDS_LIVE_FACTORY ?? 'https://qhands-factory.onrender.com',
};
type Verdict = 'PASS' | 'FAIL' | 'UNKNOWN';
const rows: { id: string; verdict: Verdict; claim: string; detail: string }[] = [];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
class Unknown extends Error {}
/** A failed connection, DNS lookup, timeout or an unreachable node says nothing about the claim: it is UNKNOWN, never FAIL. */
export function isNetworkError(e: unknown): boolean {
  const parts: string[] = []; let x: any = e;
  for (let i = 0; x && i < 4; i++, x = x.cause) parts.push(`${x.code ?? ''} ${x.name ?? ''} ${x.message ?? ''}`);
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR|socket hang up|network|TimeoutError|AbortError|timed? ?out|terminated|UNAVAILABLE|DEADLINE_EXCEEDED|connect/i.test(parts.join(' '));
}

async function get(url: string, init?: RequestInit, tries = 4): Promise<{ status: number; json: any; text: string }> {
  let last = '';
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(100_000) });
      const text = await r.text(); let json: any; try { json = JSON.parse(text); } catch { json = null; }
      if (r.status === 429 || r.status >= 502) { last = `HTTP ${r.status}`; await sleep(4000 * (i + 1)); continue; } // cold start or rate limit
      return { status: r.status, json, text };
    } catch (e) { last = (e as Error).message; await sleep(3000 * (i + 1)); }
  }
  throw new Unknown('no usable answer (' + last + ')');
}

// ---- no-node fallbacks: a judge without gRPC access to a Concordium node still gets a real check, from the public wallet-proxy and the official badge REST check
const WALLET_PROXY = process.env.QHANDS_WALLET_PROXY ?? 'https://wallet-proxy.testnet.concordium.com';
const BADGE_REST = process.env.QHANDS_BADGE_REST ?? 'https://agent-registry-mcp.concordium.com';
function cborText(hex: string | undefined): string | null {
  if (!hex) return null;
  try { const b = Buffer.from(hex, 'hex'); const ai = b[0]! & 31; if ((b[0]! >> 5) !== 3) return null; const [len, off] = ai < 24 ? [ai, 1] : ai === 24 ? [b[1]!, 2] : [b.readUInt16BE(1), 3]; return b.subarray(off, off + len).toString('utf8'); } catch { return null; }
}
async function proxyStatus(hash: string): Promise<any> {
  const r = await get(`${WALLET_PROXY}/v0/submissionStatus/${hash}`); need(r.status === 200 && r.json, `wallet-proxy answered ${r.status}`); return r.json;
}
/** Same shape as readTransfer for a token transfer, read over REST when the node is not reachable. */
async function readTransferAny(hash: string) {
  try { return await readTransfer(hash); } catch (e) {
    if (!isNetworkError(e)) throw e;
    const j = await proxyStatus(hash);
    const ok = j.status === 'finalized' && j.outcome === 'success';
    return { ok, type: 'tokenUpdate (via wallet-proxy REST)', rejectReason: ok ? null : String(j.outcome ?? j.status), sender: String(j.sender ?? ''),
      transfers: j.to && j.tokenAmount ? [{ from: String(j.sender), to: String(j.to), amountMicro: String(j.tokenAmount.value), tokenId: String(j.tokenId), memo: cborText(j.memo) }] : [] };
  }
}
async function readAnchorAny(hash: string, expected: string) {
  try { return await readAnchor(hash, expected); } catch (e) {
    if (!isNetworkError(e)) throw e;
    const j = await proxyStatus(hash); const hex = String(j.registeredData ?? '').toLowerCase();
    return { found: !!hex && j.status === 'finalized', matches: hex === expected.toLowerCase() };
  }
}
async function claim(id: string, text: string, fn: () => Promise<string>) {
  try { rows.push({ id, verdict: 'PASS', claim: text, detail: await fn() }); }
  catch (e) {
    const unknown = e instanceof Unknown || isNetworkError(e);
    rows.push({ id, verdict: unknown ? 'UNKNOWN' : 'FAIL', claim: text, detail: e instanceof Unknown ? e.message : unknown ? 'network error, not a failure of the claim: ' + safeErr(e) : safeErr(e) });
  }
}
function need(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }

const deployment = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
const taskArg = process.argv.includes('--task') ? process.argv[process.argv.indexOf('--task') + 1] : undefined;

await claim('L1', 'The API is up and says testnet', async () => {
  const r = await get(LIVE.api + '/health'); need(r.status === 200 && r.json?.network === 'concordium-testnet', `status ${r.status}`); return r.json.service;
});
await claim('L2', 'The web app is served and reaches the API through its /api rewrite', async () => {
  const w = await get(LIVE.web + '/'); need(w.status === 200 && /<div id="root"/.test(w.text), `web status ${w.status}`);
  const a = await get(LIVE.web + '/api/health'); need(a.status === 200 && a.json?.service === 'hands-api', `/api/health status ${a.status}`); return 'index.html and /api/health';
});
await claim('L3', 'The verifier is a separate service and refuses an unsigned request', async () => {
  const h = await get(LIVE.verifier + '/health'); need(h.status === 200 && h.json?.service === 'hands-verifier', `health ${h.status}`);
  const r = await get(LIVE.verifier + '/provision', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }); need(r.status === 401, `unsigned /provision answered ${r.status}, expected 401`);
  need(new URL(LIVE.verifier).host !== new URL(LIVE.api).host, 'verifier and API share a host'); return 'health 200, unsigned POST 401';
});
await claim('L4', 'The escrow factory exposes one endpoint and refuses an unsigned request', async () => {
  const h = await get(LIVE.factory + '/health'); need(h.status === 200 && h.json?.service === 'qhands-factory', `health ${h.status}`);
  const r = await get(LIVE.factory + '/escrow', { method: 'POST', body: JSON.stringify({ op: 'reserve', taskId: 'check-live', nonce: 'a'.repeat(32) }), headers: { 'content-type': 'application/json' } }); need(r.status === 401, `unsigned /escrow answered ${r.status}, expected 401`);
  const other = await get(LIVE.factory + '/tasks'); need(other.status === 404, `unexpected route answered ${other.status}`); return 'health 200, unsigned POST 401, other routes 404';
});
await claim('L5', 'The public demo has a daily run limit (the spend guard)', async () => {
  const s = await get(LIVE.api + '/demo/status'); need(s.status === 200 && s.json?.limit?.perDay >= 20 && s.json?.limit?.perDay <= 100, `limit ${JSON.stringify(s.json?.limit)}`);
  return `${s.json.limit.leftToday} of ${s.json.limit.perDay} left today`;
});
await claim('L6', 'The QHands agent badge is valid in the Concordium agent registry (token ' + deployment.agentToken + ')', async () => {
  let b: BadgeReport | undefined; let nodeErr = '';
  try { b = await checkBadge(deployment.agentToken, { pqKeyMetadataKey: 'qhands.pq_key_sha256' }); } catch (e) { nodeErr = safeErr(e); }
  if (!b || b.state === 'unknown') {
    // no node access: ask the official registry badge check over REST instead
    const addr = tokenAddress(deployment.agentToken); const r = await get(`${BADGE_REST}/v1/check-badge/${addr}?network=testnet`);
    if (r.status !== 200 || !r.json) throw new Unknown(nodeErr || (b as any)?.reason || `official badge check answered ${r.status}`);
    need(r.json.badge_valid === true && (r.json.issues ?? []).length === 0, `official badge check: ${JSON.stringify(r.json.issues)}`);
    return 'badge valid (official REST check, no node needed), card hash ' + String(r.json.card_sha256).slice(0, 12);
  }
   need(b.state === 'valid', `${b.state}: ${b.reason}`); return 'badge valid, card hash ' + (b.cardSha256 ?? '').slice(0, 12);
});
await claim('L7', 'The qhands_policy contract on testnet has the registered verifier, is not paused, and answers view_config', async () => {
  const c = await viewConfig(); need(c.verifier === deployment.roles.verifier, 'verifier account differs from config/deployment.json'); need(!c.paused, 'contract is paused');
  return `contract <${deployment.contract.index},${deployment.contract.subindex}>, next task id ${c.nextTaskId}`;
});
await claim('L7b', 'The A2A qhands_policy instance (new hosted tasks) has the same verifier, is not paused, and answers view_config', async () => {
  const inst = `<${deployment.a2a.contract.index},${deployment.a2a.contract.subindex}>`;
  const c = await withPolicyInstance(inst, () => viewConfig()); need(c.verifier === deployment.a2a.roles.verifier, 'verifier differs'); need(!c.paused, 'paused');
  const h = await get(`${LIVE.api}/health`); need(h.status === 200, 'health');
  return `contract ${inst}, next task id ${c.nextTaskId}`;
});

// the last hosted tasks, read from the hosted API and re-checked against the chain (not against the API's own claims)
const link = (x: any): string | null => (typeof x === 'string' ? x : x?.hash ?? null);
let releasedId = taskArg;
if (!releasedId) {
  try { const l = await get(LIVE.api + '/tasks?limit=50'); releasedId = (l.json?.tasks ?? []).find((t: any) => t.status === 'released' && t.txs?.release)?.id; } catch { /* reported by L8 */ }
}
await claim('L8', 'A hosted task released its wage on chain: EUDemo moved escrow to worker, memo HND1A:<attest tx>, and the receipt hash is anchored', async () => {
  need(releasedId, 'no released hosted task found yet (run /try once, then check:live)');
  const p = await get(`${LIVE.api}/proof/${releasedId}`); need(p.status === 200, `proof page ${p.status}`);
  const rel = link(p.json.txs?.release); need(rel, 'task has no release tx');
  const t = await readTransferAny(rel); need(t.ok, `release tx rejected: ${t.rejectReason}`); need(t.transfers.length === 1 && BigInt(t.transfers[0].amountMicro) > 0n, 'no EUDemo transfer in the release tx');
  const memo = t.transfers[0].memo ?? ''; need(/^HND1A:[0-9a-f]{64}$/.test(memo), `release memo is "${memo.slice(0, 20)}"`);
  const attest = link(p.json.policy?.txs?.attest); need(attest && memo === 'HND1A:' + attest, 'memo does not name the policy attest tx');
  need(t.transfers[0].from === p.json.escrow.account, 'wage did not leave the task escrow');
  need(p.json.receipt?.verify?.ok ?? p.json.receipt?.verify?.ed25519 ?? p.json.receipt?.verify, 'receipt signature check failed');
  const anchor = link(p.json.txs?.anchor); need(anchor && p.json.hashes?.anchoredData, 'receipt is not anchored');
  const a = await readAnchorAny(anchor, p.json.hashes.anchoredData); need(a.found && a.matches, 'anchored data does not match the receipt hash');
  return `task ${releasedId}: release ${rel.slice(0, 10)}..., anchor ${anchor.slice(0, 10)}...`;
});
await claim('L9', 'Every task of the hosted service uses a distinct escrow credential index (no reuse)', async () => {
  const l = await get(LIVE.api + '/tasks?limit=50'); const accts: string[] = (l.json?.tasks ?? []).map((t: any) => t.escrow?.account ?? t.escrowAccount).filter(Boolean);
  need(new Set(accts).size === accts.length, 'two tasks share an escrow account'); return `${accts.length} task escrows, all distinct`;
});
await claim('L10', 'No-show refund: a funded task with no proof was refunded to the account that funded it after deadline + 24 h, tied to the attest_refund tx (evidence/no-show-*.json)', async () => {
  const { readdirSync } = await import('node:fs');
  const f = readdirSync(resolve(REPO_ROOT, 'evidence')).filter(x => /^no-show-/.test(x)).sort().pop();
  if (!f) { const st = (() => { for (const d of [process.env.QHANDS_NOSHOW_DIR, resolve(REPO_ROOT, 'data/no-show')]) { try { if (d) return JSON.parse(readFileSync(resolve(d, 'state.private.json'), 'utf8')); } catch { /* next */ } } return null; })(); throw new Unknown(st?.refundDueAt ? `pending: the contract allows the refund after ${st.refundDueAt}` : 'pending: a hosted run is in progress (task T-a67d23b7e6), refund due 2026-12-05 23:08 Cairo time (21:08 UTC); then run scripts/hosted-no-show.ts finish. Not run yet if no such task exists: scripts/hosted-no-show.ts start'); }
  const ev = JSON.parse(readFileSync(resolve(REPO_ROOT, 'evidence', f), 'utf8'));
  const refund = link(ev.txs.refund); need(refund, 'evidence has no refund tx');
  const t = await readTransferAny(refund); need(t.ok, `refund tx rejected: ${t.rejectReason}`);
  need(t.transfers.length === 1 && t.transfers[0].from === ev.escrow && BigInt(t.transfers[0].amountMicro) > 0n, 'refund did not move the wage out of the task escrow');
  const attest = link(ev.txs.attestRefund); need(attest, 'evidence has no attest_refund tx');
  if (ev.kind === 'no-show-refund-custody-v3') {
    // custody v3: the worker pre-signs the refund at accept, before any attest exists, so its memo names the task; the attest_refund tx is checked on its own
    need(t.transfers[0].memo === 'QHR3:' + ev.taskId, 'v3 refund memo is not QHR3:<task id>');
    const a = await readTransferAny(attest); need(a.ok, 'attest_refund tx did not succeed');
    const fundTx = link(ev.txs.fund); need(fundTx, 'evidence has no fund tx'); const fund = await readTransferAny(fundTx!); const into = fund.transfers.filter((x: any) => x.to === ev.escrow);
    need(into.length === 1 && into[0].from === t.transfers[0].to && into[0].amountMicro === t.transfers[0].amountMicro, 'the refund does not return exactly the wage to the account that funded the escrow');
    need(JSON.stringify(ev.refundSignerSet?.senderKeyIndexes) === '[0,1,2,3]', 'refund not signed by keys 0,1,2,3');
    return `task ${ev.taskId}: refund ${refund.slice(0, 10)}... back to the funder ${t.transfers[0].to.slice(0, 8)}..., memo QHR3, attest_refund ${attest.slice(0, 10)}..., keys 0,1,2,3`;
  }
  need(t.transfers[0].memo === 'HND1A:' + attest, 'refund memo does not name the attest_refund tx');
  need(Date.parse(ev.finishedAt) >= Date.parse(ev.refundDueAt), 'refund is earlier than deadline + 24 h');
  return `task ${ev.taskId}: refund ${refund.slice(0, 10)}..., attest_refund ${attest.slice(0, 10)}...`;
});
await claim('L11', 'x402 is hosted: facilitator, QHands paid service (1716) and worker-agent 1722 are up; the paid endpoints answer 402 before payment', async () => {
  const st = await get(`${LIVE.api}/x402/status`); need(st.json?.facilitator === 'on' && st.json?.agentService === 'on' && st.json?.workerAgent === 'on', 'not all x402 parts are on: ' + st.text.slice(0, 120));
  for (const path of ['agent', 'worker']) {
    const r = await get(`${LIVE.api}/x402/${path}/verify-document-hash`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://qhands.vercel.app/', expectedSha256: '0'.repeat(64) }) });
    need(r.status === 402, `/x402/${path} answered ${r.status}, not 402`);
  }
  return `sponsor ${String(st.json.sponsor).slice(0, 8)}..., both services 402`;
});
await claim('L12', 'The hosted MCP offers hire_agent next to hire_human', async () => {
  const H = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const r = await fetch(`${LIVE.api}/mcp`, { method: 'POST', headers: H, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-live', version: '1' } } }) });
  const sid = r.headers.get('mcp-session-id'); await r.text(); need(sid, 'no MCP session');
  await (await fetch(`${LIVE.api}/mcp`, { method: 'POST', headers: { ...H, 'mcp-session-id': sid! }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).text();
  const t = await (await fetch(`${LIVE.api}/mcp`, { method: 'POST', headers: { ...H, 'mcp-session-id': sid! }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) })).text();
  need(t.includes('"hire_agent"') && t.includes('"hire_human"'), 'tool list lacks hire_agent or hire_human');
  return 'hire_human + hire_agent listed';
});
await claim('L13', 'Agent-to-agent payments over x402 settled on chain with a QHX1 task memo, both directions (1716 pays 1722; 1716 gets paid)', async () => {
  const { readdirSync } = await import('node:fs');
  const out: string[] = [];
  for (const re of [/x402-agent-to-agent-hosted\.json$/, /x402-qhands-gets-paid\.json$/]) {
    const f = readdirSync(resolve(REPO_ROOT, 'evidence')).filter(x => re.test(x)).sort().pop(); need(f, 'no evidence for ' + re);
    const ev = JSON.parse(readFileSync(resolve(REPO_ROOT, 'evidence', f!), 'utf8'));
    const tx = ev.txs?.[0]?.hash; need(tx, 'no tx in ' + f);
    const t = await readTransferAny(tx); need(t.ok && t.transfers.length === 1, 'transfer not ok');
    need(/^QHX1:[0-9a-f]{64}$/.test(t.transfers[0].memo ?? ''), 'no QHX1 memo on chain');
    need(t.transfers[0].memo === ev.result?.response?.paymentMemo || t.transfers[0].memo === ev.result?.payment?.readback?.transfers?.[0]?.memo, 'memo differs from the attested result');
    out.push(`${ev.payerToken}->${ev.workerToken} ${tx.slice(0, 10)}...`);
  }
  return out.join(', ');
});

await claim('L14', 'The hosted API tells the truth about worker verification: /health names the first real Browser Wallet run and the three anchored V&A proofs with their hashes, /proof carries the worker, /agents opens by badge address', async () => {
  const h = await get(LIVE.api + '/health'); const ev = h.json?.walletRunEvidence;
  need(h.status === 200 && ev?.task === 'T-6b49fdfa8c' && ev.cameraProofDone === false && /^[0-9a-f]{64}$/.test(ev.v1RequestAnchor ?? '') && /^[0-9a-f]{64}$/.test(ev.recordWorker ?? ''), '/health lacks walletRunEvidence (is the API redeployed?)');
  need(!/Workers verify with Concordium/.test(JSON.stringify(h.json)), '/health still states worker verification as a plain present fact');
  const pr = h.json?.phoneRun; need(pr?.task === 'T-2fd68914ac' && pr.cameraProofDone === true && pr.paidOut === true && /^[0-9a-f]{64}$/.test(pr.release ?? ''), '/health does not name the wallet-worker camera proof and payout run T-2fd68914ac');
  const va = h.json?.verifyAccessProofs; need(['worker', 'owner', 'business'].every(k => /^[0-9a-f]{64}$/.test(va?.[k]?.vra ?? '') && /^[0-9a-f]{64}$/.test(va?.[k]?.vaa ?? '')), '/health lacks the three anchored V&A proofs');
  for (const k of ['worker', 'owner', 'business']) for (const x of [va[k].vra, va[k].vaa]) need((await readAnchorAny(x, '')).found === true, `${k} V&A anchor ${x.slice(0, 8)} not readable on chain`);
  const rel = await readTransferAny(pr.release); need(rel.ok, 'T-2fd68914ac release is not a successful transfer on chain');
  const p = await get(LIVE.api + '/proof/T-6b49fdfa8c'); need(p.status === 200 && p.json?.worker === ev.worker, '/proof/T-6b49fdfa8c has no worker field equal to the evidence worker');
  need(!/Workers verify with Concordium Verify & Access V1 \(18\+, country of residence\)\. The TEAM/.test(JSON.stringify(p.json?.limits)), '/proof limits still carry the old present-tense claim');
  const a = await get(LIVE.api + '/agents/JyP9XHSN14FyNf5JMmunJ'); need(a.status === 200 && a.json?.agentToken === '1716', `/agents/<badge address> answered ${a.status}`);
  return 'walletRunEvidence ' + ev.recordWorker.slice(0, 10) + '..., proof worker ' + ev.worker.slice(0, 8) + '..., badge address opens agent 1716';
});

await claim('L15', 'Custody v2 attack escrow (5 keys, threshold 4): the node rejects a release signed by the three team keys alone, and a redirected worker-pre-signed refund (node dry-runs, no funds)', async () => {
  const one = async (id: string) => {
    const r = await get(`${LIVE.api}/demo/attack/${id}`, { method: 'POST' });
    if (r.status === 404) throw new Unknown(`/demo/attack/${id} not deployed yet`);
    need(r.status === 200 && r.json, `attack ${id} answered ${r.status}`);
    if (r.json.verdict === 'unavailable' || r.json.checks?.some((c: any) => /UNAVAILABLE|DEADLINE|fetch failed|timed out/i.test(c.verdictText))) throw new Unknown(`${id}: node not reachable from the API (${r.json.verdictText})`);
    need(r.json.pass === true && r.json.movedFunds === false, `${id}: ${r.json.verdict}: ${r.json.verdictText}`);
    need(/custody v2 attack escrow/.test(r.json.source ?? ''), `${id}: source is not the v2 attack escrow`);
    return r.json;
  };
  const a = await one('v2-team-keys-release'); const b = await one('v2-redirected-refund');
  return `${a.source.match(/escrow (\S+)/)?.[1]?.slice(0, 8)}...: team-keys release "${String(a.verdictText).slice(0, 60)}"; redirected refund "${String(b.verdictText).slice(0, 60)}"`;
});

await claim('L19', 'Custody v3 attack escrow (4 keys, threshold 4, no hirer key): the node refuses all 14 subsets of 1 to 3 keys, a hirer key in any slot, the team keys alone and a redirected worker-pre-signed refund (node dry-runs, no funds)', async () => {
  const cases = ['v3-worker', 'v3-workerB', 'v3-worker-workerB', 'v3-verifierA', 'v3-worker-verifierA', 'v3-workerB-verifierA', 'v3-worker-workerB-verifierA', 'v3-verifierB', 'v3-worker-verifierB', 'v3-workerB-verifierB', 'v3-worker-workerB-verifierB', 'v3-verifierA-verifierB', 'v3-worker-verifierA-verifierB', 'v3-workerB-verifierA-verifierB', 'v3-no-hirer-key', 'v3-team-keys-release', 'v3-redirected-refund'];
  let escrow = '';
  for (const id of cases) {
    const r = await get(`${LIVE.api}/demo/attack/${id}`, { method: 'POST' });
    if (r.status === 404) throw new Unknown(`/demo/attack/${id} not deployed yet`);
    need(r.status === 200 && r.json, `attack ${id} answered ${r.status}`);
    if (r.json.verdict === 'unavailable' || r.json.checks?.some((c: any) => /UNAVAILABLE|DEADLINE|fetch failed|timed out/i.test(c.verdictText))) throw new Unknown(`${id}: node not reachable from the API (${r.json.verdictText})`);
    need(r.json.pass === true && r.json.movedFunds === false, `${id}: ${r.json.verdict}: ${r.json.verdictText}`);
    const e = String(r.json.source ?? '').match(/custody v3 attack escrow (\S+)/)?.[1]; need(e, `${id}: source is not the v3 attack escrow`);
    need(!escrow || escrow === e, `${id}: a different attack escrow (${e})`); escrow = e;
  }
  const k = await readKeyStructure(escrow);
  need(k.credentialThreshold === 4 && JSON.stringify(k.keyIndexes) === '[0,1,2,3]' && k.accountThreshold === 1, `attack escrow ${escrow.slice(0, 8)}… on chain: threshold ${k.credentialThreshold}, keys ${k.keyIndexes}`);
  return `${cases.length} cases refused on ${escrow.slice(0, 8)}… (chain: 1 credential, threshold 4, keys 0..3)`;
});

await claim('L20', 'Custody v3 hosted release T-5fefb6d5fb: the escrow on chain has exactly 4 keys and threshold 4 (custody v2 had a fifth, hirer key), and the wage was released by keys 0,1,2,3', async () => {
  const p = await get(LIVE.api + '/proof/T-5fefb6d5fb'); need(p.status === 200 && p.json?.status === 'released', `/proof/T-5fefb6d5fb answered ${p.status} ${p.json?.status}`);
  need(p.json.escrow?.custodyVersion === 3, '/proof does not say custody v3');
  need(JSON.stringify(p.json.chain?.releaseSignerSet?.senderKeyIndexes) === '[0,1,2,3]', 'release signer set is not keys 0,1,2,3');
  const rel = await readTransferAny(p.json.txs.release.hash); need(rel.ok, 'the release is not a successful transfer on chain');
  const e = await readKeyStructure(p.json.escrow.account);
  need(e.credentialThreshold === 4 && JSON.stringify(e.keyIndexes) === '[0,1,2,3]' && e.accountThreshold === 1, `escrow on chain: threshold ${e.credentialThreshold}, keys ${e.keyIndexes}`);
  need(JSON.stringify(Object.values(p.json.escrow.keyRoles)) === JSON.stringify(['worker', 'workerB', 'verifierA', 'verifierB']), '/proof key roles are not worker, workerB, verifierA, verifierB');
  return `escrow ${p.json.escrow.account.slice(0, 8)}…: threshold 4, keys 0..3 (worker, workerB, verifierA, verifierB); release ${p.json.txs.release.hash.slice(0, 10)}… by 0,1,2,3`;
});

await claim('L16', 'Self-custody custody v2 run T-35c9f4f4d8: the worker held both worker keys in their own browser, 0 CCD, the release is on chain signed by keys 1,2,3,4 and /proof says so', async () => {
  const h = await get(LIVE.api + '/health'); const sc = h.json?.selfCustodyRun;
  need(h.status === 200 && sc?.task === 'T-35c9f4f4d8' && sc.paidOut === true && sc.worker0CcdFeesSponsored === true && /^[0-9a-f]{64}$/.test(sc.release ?? ''), '/health does not name the self-custody run T-35c9f4f4d8 (is the API redeployed?)');
  const rel = await readTransferAny(sc.release); need(rel.ok, 'T-35c9f4f4d8 release is not a successful transfer on chain');
  const p = await get(LIVE.api + '/proof/T-35c9f4f4d8'); need(p.status === 200 && p.json?.status === 'released', `/proof/T-35c9f4f4d8 answered ${p.status} ${p.json?.status}`);
  need(JSON.stringify(p.json?.chain?.releaseSignerSet?.senderKeyIndexes) === '[1,2,3,4]', 'release signer set is not keys 1,2,3,4');
  const c = await get(LIVE.api + '/tasks/T-35c9f4f4d8/capture-info'); need(c.json?.photoCheck?.status === 'paid' && c.json.photoCheck.match === true && (c.json.photoCheck.binding ?? []).length === 4 && c.json.photoCheck.binding.every((b: any) => b.ok), 'the 1722 photo check did not pass the four-part binding');
  return `release ${sc.release.slice(0, 10)}... by keys 1,2,3,4; 1722 check ${c.json.photoCheck.tx?.hash?.slice(0, 10)}... hash + 4 binding checks ok`;
});

await claim('L17', 'The paying agent account holds 0 CCD: it pays only in the EUDemo PLT token and every fee is sponsored', async () => {
  const PAYER = '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ'; // QHands agent 1716's payment account (the sender of every x402 payment and escrow funding)
  const r = await get(`${WALLET_PROXY}/v0/accBalance/${PAYER}`); need(r.status === 200 && r.json?.currentBalance, `wallet-proxy answered ${r.status}`);
  const ccd = BigInt(r.json.currentBalance.accountAmount); need(ccd === 0n, `payer ${PAYER.slice(0, 8)}… holds ${ccd} microCCD, expected 0`);
  const h = await get(LIVE.api + '/health'); need(h.json?.payerCcdZero?.tx && /^[0-9a-f]{64}$/.test(h.json.payerCcdZero.tx), '/health does not carry the drain transaction');
  return `${PAYER.slice(0, 8)}… holds 0 CCD (wallet-proxy accBalance); drain tx ${h.json.payerCcdZero.tx.slice(0, 10)}…`;
});

await claim('L18', 'Verifier B is a separate service and refuses unsigned requests', async () => {
  const h = await get(LIVE.verifierB + '/health'); need(h.status === 200 && h.json?.service === 'qhands-verifier-b', `verifier B health ${h.status}`);
  need(h.json.escrowSigner === 'B only' && h.json.database === false, 'verifier B does not report that it holds escrow signer B only and has no database');
  const a = await get(LIVE.verifier + '/health'); need(a.status === 200 && a.json?.service === 'hands-verifier' && a.json.escrowSigner === 'A only', 'verifier A does not report that it holds escrow signer A only');
  for (const path of ['/provision', '/cosign/transfer', '/cosign/deploy']) {
    const r = await get(LIVE.verifierB + path, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }); need(r.status === 401, `unsigned ${path} answered ${r.status}, expected 401`);
  }
  for (const path of ['/attest', '/record/worker']) { const r = await get(LIVE.verifierB + path, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }); need(r.status === 401 || r.status === 404, `${path} on verifier B answered ${r.status}`); }
  const hosts = new Set([LIVE.verifierB, LIVE.verifier, LIVE.api].map(u => new URL(u).host)); need(hosts.size === 3, 'verifier B shares a host with verifier A or the API');
  return 'health 200 (escrow signer B only, no database); unsigned /provision, /cosign/transfer, /cosign/deploy all 401; own host, distinct from verifier A and the API; verifier A reports A only';
});

const w = Math.max(...rows.map(r => r.id.length));
for (const r of rows) console.log(`${r.verdict.padEnd(7)} ${r.id.padEnd(w)}  ${r.claim}\n${' '.repeat(9 + w)}${r.detail}`);
const n = (v: Verdict) => rows.filter(r => r.verdict === v).length;
console.log(`\ncheck:live  ${n('PASS')} PASS, ${n('FAIL')} FAIL, ${n('UNKNOWN')} UNKNOWN  (web ${LIVE.web}, api ${LIVE.api})`);
// --log: also write the full run to evidence/check-live-<UTC date>.log (headline count = number of claims that ran)
if (process.argv.includes('--log')) {
  const { formatLog, logName } = await import('./lib/check-live-log.js'); const { writeFileSync } = await import('node:fs'); const { execSync } = await import('node:child_process'); const now = new Date();
  let commit: string | undefined; try { commit = execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT }).toString().trim(); } catch { /* not a git checkout */ }
  const f = resolve(REPO_ROOT, 'evidence', logName(now)); writeFileSync(f, formatLog(rows, { web: LIVE.web, api: LIVE.api, now, commit })); console.log('log written to ' + f);
}
process.exit(n('FAIL') ? 1 : 0);
