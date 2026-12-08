/**
 * `qhands-verify claims`: every claim QHands makes that can be checked from outside, re-run against the hosted services, the public
 * testnet node and public REST endpoints only. No keys, no account, no repository checkout.
 * PASS / FAIL / UNKNOWN per claim. UNKNOWN = a hosted dependency or the node did not answer (429, 5xx, timeout); it is not a pass.
 */
import { createHash } from 'node:crypto';
import * as sdk from '@concordium/web-sdk';
import { isNetworkError, BADGE_REST, NETWORKS, tokenAddress, type ChainReader } from './chain.js';
import { refundChecks, consentChecks, type HttpGet } from './task-chain.js';

export type Verdict = 'PASS' | 'FAIL' | 'UNKNOWN' | 'SKIP';
export interface Row { id: string; verdict: Verdict; claim: string; detail: string }
export interface HttpRes { status: number; json: any; text: string; headers: { get(name: string): string | null } }
export type Http = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<HttpRes>;
export class Unknown extends Error {}
/** A hook whose facts are not published yet: reported, never a failure. */
export class Skip extends Error {}

export const LIVE_DEFAULTS = {
  web: 'https://qhands.vercel.app', api: 'https://qhands-api.onrender.com', verifier: 'https://qhands-verifier.onrender.com',
  verifierB: 'https://qhands-verifier-b.vercel.app/api', factory: 'https://qhands-factory.onrender.com',
};
export type Live = typeof LIVE_DEFAULTS;
/** Public facts of the testnet deployment (also in config/deployment.json of the repository). */
export const DEPLOYMENT = {
  agentToken: '1716', verifier: '3xPJi8JnQDEkVmQQSeCQvU7fMypTeYN24hvHVuxZLe44JQjDXP',
  policyPrevious: NETWORKS.testnet.policyPrevious, policy: NETWORKS.testnet.policy, payer: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ',
  refundedTask: 'T-a3509b4611', selfCustodyTask: 'T-35c9f4f4d8', v3ReleaseTask: 'T-5fefb6d5fb',
  evidenceBase: 'https://raw.githubusercontent.com/goat-dev8/qhands/main/evidence/',
  x402Evidence: ['a2a-2026-12-04T18-56-02-359Z-x402-agent-to-agent-hosted.json', 'a2a-2026-12-04T19-06-12-789Z-x402-qhands-gets-paid.json'],
};
/** A made-up transaction hash: the node (or wallet-proxy) must answer "absent". A reader that "finds" it is broken or lying. */
export const BOGUS_TX = createHash('sha256').update('qhands-verify control: this transaction does not exist').digest('hex');
export const V3_ATTACK_CASES = ['v3-worker', 'v3-workerB', 'v3-worker-workerB', 'v3-verifierA', 'v3-worker-verifierA', 'v3-workerB-verifierA', 'v3-worker-workerB-verifierA', 'v3-verifierB', 'v3-worker-verifierB', 'v3-workerB-verifierB', 'v3-worker-workerB-verifierB', 'v3-verifierA-verifierB', 'v3-worker-verifierA-verifierB', 'v3-workerB-verifierA-verifierB', 'v3-no-hirer-key', 'v3-team-keys-release', 'v3-redirected-refund'];

export interface ClaimsDeps { http: Http; chain: ChainReader; live?: Partial<Live>; registrySample?: unknown; now?: () => number }
export function need(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
const short = (h: unknown) => (typeof h === 'string' && h ? `${h.slice(0, 10)}…` : 'none');
const link = (x: any): string | null => (typeof x === 'string' ? x : x?.hash ?? null);
const POST = (body = '{}') => ({ method: 'POST', body, headers: { 'content-type': 'application/json' } });

/** Real HTTP with retries: 429 and 502+ are a cold start or a rate limit, retried, then UNKNOWN. */
export function realHttp(f: typeof fetch = fetch, tries = 3, timeoutMs = 60_000): Http {
  return async (url, init) => {
    let last = '';
    for (let i = 0; i < tries; i++) {
      try {
        const r = await f(url, { ...init, signal: AbortSignal.timeout(timeoutMs) } as RequestInit);
        const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
        if (r.status === 429 || r.status >= 502) { last = `HTTP ${r.status}`; await new Promise(res => setTimeout(res, 2500 * (i + 1))); continue; }
        return { status: r.status, json, text, headers: r.headers };
      } catch (e) { last = (e as Error).message; await new Promise(res => setTimeout(res, 2000 * (i + 1))); }
    }
    throw new Unknown(`no usable answer from ${new URL(url).host} (${last})`);
  };
}
/** The narrow GET the task checks use, on top of an Http. */
export const httpGet = (http: Http): HttpGet => async url => { const r = await http(url); return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json }; };

/** The official badge check reports its own chain RPC failure as an issue; that says nothing about the badge. */
export const badgeServiceHiccup = (j: any): boolean => (j?.issues ?? []).some((i: any) => /lookup failed|RPC error|RPC failed|status: (Internal|Unavailable)/i.test(String(i?.message ?? '')));

/** Pure: qhands_policy.view_config. */
export function parseViewConfig(hex: string) {
  const b = Buffer.from(hex, 'hex');
  return { registry: `<${b.readBigUInt64LE(0)},${b.readBigUInt64LE(8)}>`, verifier: sdk.AccountAddress.fromBuffer(b.subarray(48, 80) as any).address, paused: b[80] === 1, nextTaskId: b.readBigUInt64LE(81).toString() };
}

type ClaimFn = () => Promise<string>;
interface ClaimDef { id: string; text: string; run: ClaimFn; hook?: boolean }

export function defineClaims(d: ClaimsDeps): ClaimDef[] {
  const L = { ...LIVE_DEFAULTS, ...(d.live ?? {}) }; const { http, chain } = d;
  const okTx = async (hash: string) => { const t = await chain.tx(hash); need(t.found, `${short(hash)} is not on chain`); return t; };
  const attack = async (id: string, re: RegExp) => {
    const r = await http(`${L.api}/demo/attack/${id}`, { method: 'POST' });
    if (r.status === 404) throw new Unknown(`/demo/attack/${id} not deployed`);
    need(r.status === 200 && r.json, `attack ${id} answered ${r.status}`);
    if (r.json.verdict === 'unavailable' || r.json.checks?.some((c: any) => /UNAVAILABLE|DEADLINE|fetch failed|timed out/i.test(c.verdictText))) throw new Unknown(`${id}: node not reachable from the API`);
    need(r.json.pass === true && r.json.movedFunds === false, `${id}: ${r.json.verdict}: ${String(r.json.verdictText).slice(0, 80)}`);
    const e = String(r.json.source ?? '').match(re)?.[1]; need(e, `${id}: unexpected source`);
    return { escrow: e, json: r.json };
  };
  const viewConfig = async (contract: string) => {
    const v = await chain.view(contract, 'qhands_policy.view_config', ''); need(v.ok && v.returnHex, `view_config on ${contract} rejected: ${v.reject}`);
    return parseViewConfig(v.returnHex);
  };
  const claims: ClaimDef[] = [
    { id: 'C0', text: 'Control: a made-up transaction hash comes back absent (the chain reader does not invent results)', run: async () => {
      const t = await chain.tx(BOGUS_TX); need(!t.found, `the reader returned a transaction for a made-up hash (via ${t.source})`); return `absent (via ${t.source})`;
    } },
    { id: 'L1', text: 'The API is up and says testnet', run: async () => {
      const r = await http(L.api + '/health'); need(r.status === 200 && r.json?.network === 'concordium-testnet', `status ${r.status}`); return String(r.json.service);
    } },
    { id: 'L2', text: 'The web app is served and reaches the API through its /api rewrite', run: async () => {
      const w = await http(L.web + '/'); need(w.status === 200 && /<div id="root"/.test(w.text), `web status ${w.status}`);
      const a = await http(L.web + '/api/health'); need(a.status === 200 && a.json?.service === 'hands-api', `/api/health status ${a.status}`); return 'index.html and /api/health';
    } },
    { id: 'L3', text: 'The verifier is a separate service and refuses an unsigned request', run: async () => {
      const h = await http(L.verifier + '/health'); need(h.status === 200 && h.json?.service === 'hands-verifier', `health ${h.status}`);
      const r = await http(L.verifier + '/provision', POST()); need(r.status === 401, `unsigned /provision answered ${r.status}, expected 401`);
      need(new URL(L.verifier).host !== new URL(L.api).host, 'verifier and API share a host'); return 'health 200, unsigned POST 401';
    } },
    { id: 'L4', text: 'The escrow factory exposes one endpoint and refuses an unsigned request', run: async () => {
      const h = await http(L.factory + '/health'); need(h.status === 200 && h.json?.service === 'qhands-factory', `health ${h.status}`);
      const r = await http(L.factory + '/escrow', POST(JSON.stringify({ op: 'reserve', taskId: 'qhands-verify', nonce: 'a'.repeat(32) }))); need(r.status === 401, `unsigned /escrow answered ${r.status}, expected 401`);
      const o = await http(L.factory + '/tasks'); need(o.status === 404, `unexpected route answered ${o.status}`); return 'health 200, unsigned POST 401, other routes 404';
    } },
    { id: 'L5', text: 'The public demo has a daily run limit (the spend guard)', run: async () => {
      const s = await http(L.api + '/demo/status'); need(s.status === 200 && s.json?.limit?.perDay >= 20 && s.json?.limit?.perDay <= 100, `limit ${JSON.stringify(s.json?.limit)}`);
      return `${s.json.limit.leftToday} of ${s.json.limit.perDay} left today`;
    } },
    { id: 'L6', text: `The QHands agent badge is valid in the Concordium agent registry (token ${DEPLOYMENT.agentToken})`, run: async () => {
      const addr = tokenAddress(DEPLOYMENT.agentToken, 12802);
      const r = await http(`${BADGE_REST}/v1/check-badge/${addr}?network=testnet`); need(r.status === 200 && r.json, `official badge check answered ${r.status}`);
      if (badgeServiceHiccup(r.json)) throw new Unknown('the official badge check could not read the chain itself (its own RPC failed)');
      need(r.json.network === 'testnet', `badge check answered for network ${r.json.network}`);
      need(r.json.badge_valid === true && (r.json.issues ?? []).length === 0, `official badge check: ${JSON.stringify(r.json.issues).slice(0, 160)}`);
      let cross = 'node cross-check skipped (node not reachable)';
      try {
        const a = await chain.agentOf(NETWORKS.testnet.registry, DEPLOYMENT.agentToken); need(a, 'the registry has no such token');
        need(a.ownerAccount === r.json.on_chain?.owner_account && a.metadataHashHex === r.json.card_sha256 && a.status === 'Active', 'the registry contract and the badge check disagree');
        cross = 'registry contract agrees (owner, Active, card hash)';
      } catch (e) { if (!isNetworkError(e)) throw e; }
      return `badge valid, card hash ${String(r.json.card_sha256).slice(0, 12)}; ${cross}`;
    } },
    { id: 'L7', text: `The qhands_policy contract ${DEPLOYMENT.policyPrevious} has the registered verifier, is not paused, and answers view_config`, run: async () => {
      const c = await viewConfig(DEPLOYMENT.policyPrevious); need(c.verifier === DEPLOYMENT.verifier, 'verifier account differs from the deployment'); need(!c.paused, 'contract is paused');
      return `contract ${DEPLOYMENT.policyPrevious}, next task id ${c.nextTaskId}`;
    } },
    { id: 'L7b', text: `The A2A qhands_policy instance ${DEPLOYMENT.policy} (new hosted tasks) has the same verifier, is not paused, and answers view_config`, run: async () => {
      const c = await viewConfig(DEPLOYMENT.policy); need(c.verifier === DEPLOYMENT.verifier, 'verifier differs'); need(!c.paused, 'paused');
      return `contract ${DEPLOYMENT.policy}, next task id ${c.nextTaskId}`;
    } },
    { id: 'L8', text: 'A hosted task released its wage on chain: EUDemo moved escrow to worker, memo HND1A:<attest tx>, and the receipt hash is anchored', run: async () => {
      const l = await http(L.api + '/tasks?limit=50'); const id = (l.json?.tasks ?? []).find((t: any) => t.status === 'released' && t.txs?.release)?.id; need(id, 'no released hosted task found');
      const p = await http(`${L.api}/proof/${id}`); need(p.status === 200, `proof page ${p.status}`);
      const rel = link(p.json.txs?.release); need(rel, 'task has no release tx');
      const t = await okTx(rel); need(t.ok, 'release tx did not succeed'); need(t.transfers.length === 1 && BigInt(t.transfers[0]!.amountMicro) > 0n, 'no EUDemo transfer in the release tx');
      const memo = t.transfers[0]!.memo ?? ''; const attest = link(p.json.policy?.txs?.attest);
      need(/^HND1A:[0-9a-f]{64}$/.test(memo) && attest && memo === 'HND1A:' + attest, `release memo "${memo.slice(0, 16)}" does not name the attest tx`);
      need(t.transfers[0]!.from === p.json.escrow?.account, 'wage did not leave the task escrow');
      need(p.json.receipt?.verify?.ok ?? p.json.receipt?.verify?.ed25519 ?? p.json.receipt?.verify, 'receipt signature check failed');
      const anchor = link(p.json.txs?.anchor); need(anchor && p.json.hashes?.anchoredData, 'receipt is not anchored');
      const a = await okTx(anchor); need(a.ok && a.dataHex === String(p.json.hashes.anchoredData).toLowerCase(), 'anchored data does not match the receipt hash');
      return `task ${id}: release ${short(rel)} (${t.source}), anchor ${short(anchor)}`;
    } },
    { id: 'L9', text: 'Every task of the hosted service uses a distinct escrow account (no reuse)', run: async () => {
      const l = await http(L.api + '/tasks?limit=50'); need(l.status === 200, `/tasks ${l.status}`);
      const accts: string[] = (l.json?.tasks ?? []).map((t: any) => t.escrow?.account ?? t.escrowAccount).filter(Boolean);
      need(accts.length > 0, 'no tasks'); need(new Set(accts).size === accts.length, 'two tasks share an escrow account'); return `${accts.length} task escrows, all distinct`;
    } },
    { id: 'L10', text: `No-show refund ${DEPLOYMENT.refundedTask}: refunded to the account that funded it, attest_refund on ${DEPLOYMENT.policy}, memo QHR3, keys 0,1,2,3`, run: async () => {
      const p = await http(`${L.api}/proof/${DEPLOYMENT.refundedTask}?live=0`); need(p.status === 200 && p.json?.status === 'refunded', `/proof answered ${p.status} ${p.json?.status}`);
      const checks = await refundChecks(p.json, chain); const bad = checks.filter(c => !c.ok);
      need(bad.length === 0, bad.map(c => c.name + (c.detail ? ` (${c.detail})` : '')).join('; ').slice(0, 240));
      const skipped = checks.filter(c => c.skip).length;
      return `${checks.length - skipped}/${checks.length} chain checks pass` + (skipped ? `, ${skipped} skipped (node not reachable: signer set / view_task / key structure)` : '') + `; refund ${short(link(p.json.txs.refund))}`;
    } },
    { id: 'L11', text: 'x402 is hosted: facilitator, QHands paid service (1716) and worker-agent 1722 are up; the paid endpoints answer 402 before payment', run: async () => {
      const st = await http(`${L.api}/x402/status`); need(st.json?.facilitator === 'on' && st.json?.agentService === 'on' && st.json?.workerAgent === 'on', 'not all x402 parts are on');
      for (const path of ['agent', 'worker']) {
        const r = await http(`${L.api}/x402/${path}/verify-document-hash`, POST(JSON.stringify({ url: 'https://qhands.vercel.app/', expectedSha256: '0'.repeat(64) }))); need(r.status === 402, `/x402/${path} answered ${r.status}, not 402`);
      }
      return `sponsor ${String(st.json.sponsor).slice(0, 8)}…, both services 402`;
    } },
    { id: 'L12', text: 'The hosted MCP offers hire_agent next to hire_human', run: async () => {
      const H = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
      const r = await http(`${L.api}/mcp`, { method: 'POST', headers: H, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'qhands-verify', version: '0.2.0' } } }) });
      const sid = r.headers.get('mcp-session-id'); need(sid, 'no MCP session');
      await http(`${L.api}/mcp`, { method: 'POST', headers: { ...H, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
      const t = await http(`${L.api}/mcp`, { method: 'POST', headers: { ...H, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
      need(t.text.includes('"hire_agent"') && t.text.includes('"hire_human"'), 'tool list lacks hire_agent or hire_human'); return 'hire_human + hire_agent listed';
    } },
    { id: 'L13', text: 'Agent-to-agent payments over x402 settled on chain with a QHX1 task memo, both directions (1716 pays 1722; 1716 gets paid)', run: async () => {
      const out: string[] = [];
      for (const f of DEPLOYMENT.x402Evidence) {
        const r = await http(DEPLOYMENT.evidenceBase + f); need(r.status === 200 && r.json, `evidence ${f} answered ${r.status}`); const ev = r.json;
        const tx = ev.txs?.[0]?.hash; need(tx, 'no tx in ' + f);
        const t = await okTx(tx); need(t.ok && t.transfers.length === 1, 'transfer not ok');
        const memo = t.transfers[0]!.memo ?? ''; need(/^QHX1:[0-9a-f]{64}$/.test(memo), 'no QHX1 memo on chain');
        need(memo === ev.result?.response?.paymentMemo || memo === ev.result?.payment?.readback?.transfers?.[0]?.memo, 'memo differs from the attested result');
        out.push(`${ev.payerToken}->${ev.workerToken} ${short(tx)}`);
      }
      return out.join(', ');
    } },
    { id: 'L14', text: 'The hosted API tells the truth about worker verification: /health names the first real Browser Wallet run and the three anchored V&A proofs, /proof carries the worker, /agents opens by badge address', run: async () => {
      const h = await http(L.api + '/health'); const ev = h.json?.walletRunEvidence;
      need(h.status === 200 && ev?.task === 'T-6b49fdfa8c' && ev.cameraProofDone === false && /^[0-9a-f]{64}$/.test(ev.v1RequestAnchor ?? '') && /^[0-9a-f]{64}$/.test(ev.recordWorker ?? ''), '/health lacks walletRunEvidence');
      need(!/Workers verify with Concordium/.test(h.text), '/health still states worker verification as a plain present fact');
      const pr = h.json?.phoneRun; need(pr?.task === 'T-2fd68914ac' && pr.cameraProofDone === true && pr.paidOut === true && /^[0-9a-f]{64}$/.test(pr.release ?? ''), '/health does not name the camera proof and payout run T-2fd68914ac');
      const va = h.json?.verifyAccessProofs; need(['worker', 'owner', 'business'].every(k => /^[0-9a-f]{64}$/.test(va?.[k]?.vra ?? '') && /^[0-9a-f]{64}$/.test(va?.[k]?.vaa ?? '')), '/health lacks the three anchored V&A proofs');
      for (const k of ['worker', 'owner', 'business']) for (const x of [va[k].vra, va[k].vaa]) { const a = await okTx(x); need(a.ok && a.dataHex, `${k} V&A anchor ${short(x)} carries no registered data`); }
      const rel = await okTx(pr.release); need(rel.ok, 'T-2fd68914ac release did not succeed');
      const p = await http(L.api + '/proof/T-6b49fdfa8c'); need(p.status === 200 && p.json?.worker === ev.worker, '/proof/T-6b49fdfa8c has no worker equal to the evidence worker');
      const a = await http(L.api + '/agents/JyP9XHSN14FyNf5JMmunJ'); need(a.status === 200 && a.json?.agentToken === '1716', `/agents/<badge address> answered ${a.status}`);
      return `walletRunEvidence ${short(ev.recordWorker)}, 6 V&A anchors on chain, badge address opens agent 1716`;
    } },
    { id: 'L15', text: 'Custody v2 attack escrow (5 keys, threshold 4): the node rejects a release signed by the three team keys alone, and a redirected worker-pre-signed refund (node dry-runs, no funds)', run: async () => {
      const a = await attack('v2-team-keys-release', /custody v2 attack escrow (\S+)/); await attack('v2-redirected-refund', /custody v2 attack escrow (\S+)/);
      return `${a.escrow.slice(0, 8)}…: team-keys release and redirected refund both refused`;
    } },
    { id: 'L16', text: `Self-custody custody v2 run ${DEPLOYMENT.selfCustodyTask}: the worker held both worker keys in their own browser, the release is on chain signed by keys 1,2,3,4`, run: async () => {
      const h = await http(L.api + '/health'); const sc = h.json?.selfCustodyRun;
      need(h.status === 200 && sc?.task === DEPLOYMENT.selfCustodyTask && sc.paidOut === true && sc.worker0CcdFeesSponsored === true && /^[0-9a-f]{64}$/.test(sc.release ?? ''), '/health does not name the self-custody run');
      const rel = await okTx(sc.release); need(rel.ok, 'the release is not a successful transfer on chain');
      const p = await http(`${L.api}/proof/${DEPLOYMENT.selfCustodyTask}`); need(p.status === 200 && p.json?.status === 'released', `/proof answered ${p.status}`);
      let signers = JSON.stringify(p.json?.chain?.releaseSignerSet?.senderKeyIndexes); let src = 'API chain section';
      try { const s = await chain.signers(sc.release); if (s) { signers = JSON.stringify(s.senderKeyIndexes); src = 'node'; } } catch (e) { if (!isNetworkError(e)) throw e; }
      need(signers === '[1,2,3,4]', `release signer set is ${signers}, not keys 1,2,3,4`);
      const c = await http(`${L.api}/tasks/${DEPLOYMENT.selfCustodyTask}/capture-info`);
      need(c.json?.photoCheck?.status === 'paid' && c.json.photoCheck.match === true && (c.json.photoCheck.binding ?? []).length === 4 && c.json.photoCheck.binding.every((b: any) => b.ok), 'the 1722 photo check did not pass the four-part binding');
      return `release ${short(sc.release)} by keys 1,2,3,4 (${src}); 1722 check hash + 4 binding checks ok`;
    } },
    { id: 'L17', text: 'The paying agent account holds 0 CCD: it pays only in the EUDemo PLT token and every fee is sponsored', run: async () => {
      const r = await http(`${NETWORKS.testnet.walletProxy}/v0/accBalance/${DEPLOYMENT.payer}`); need(r.status === 200 && r.json?.currentBalance, `wallet-proxy answered ${r.status}`);
      const ccd = BigInt(r.json.currentBalance.accountAmount); need(ccd === 0n, `payer holds ${ccd} microCCD, expected 0`);
      const h = await http(L.api + '/health'); need(/^[0-9a-f]{64}$/.test(h.json?.payerCcdZero?.tx ?? ''), '/health does not carry the drain transaction');
      return `${DEPLOYMENT.payer.slice(0, 8)}… holds 0 CCD (wallet-proxy); drain tx ${short(h.json.payerCcdZero.tx)}`;
    } },
    { id: 'L18', text: 'Verifier B is a separate service and refuses unsigned requests', run: async () => {
      const h = await http(L.verifierB + '/health'); need(h.status === 200 && h.json?.service === 'qhands-verifier-b', `verifier B health ${h.status}`);
      need(h.json.escrowSigner === 'B only' && h.json.database === false, 'verifier B does not report escrow signer B only and no database');
      const a = await http(L.verifier + '/health'); need(a.status === 200 && a.json?.escrowSigner === 'A only', 'verifier A does not report escrow signer A only');
      for (const path of ['/provision', '/cosign/transfer', '/cosign/deploy']) { const r = await http(L.verifierB + path, POST()); need(r.status === 401, `unsigned ${path} answered ${r.status}, expected 401`); }
      for (const path of ['/attest', '/record/worker']) { const r = await http(L.verifierB + path, POST()); need(r.status === 401 || r.status === 404, `${path} on verifier B answered ${r.status}`); }
      need(new Set([L.verifierB, L.verifier, L.api].map(u => new URL(u).host)).size === 3, 'verifier B shares a host with verifier A or the API');
      return 'health 200, unsigned POSTs 401, own host';
    } },
    { id: 'L19', text: 'Custody v3 attack escrow (4 keys, threshold 4, no hirer key): the node refuses all 14 subsets of 1 to 3 keys, a hirer key in any slot, the team keys alone and a redirected worker-pre-signed refund (node dry-runs, no funds)', run: async () => {
      const escrows = new Set<string>();
      for (let i = 0; i < V3_ATTACK_CASES.length; i += 4) {
        const part = await Promise.all(V3_ATTACK_CASES.slice(i, i + 4).map(id => attack(id, /custody v3 attack escrow (\S+)/)));
        for (const p of part) escrows.add(p.escrow);
      }
      need(escrows.size === 1, `${escrows.size} different attack escrows`); const escrow = [...escrows][0]!;
      const k = await chain.keys(escrow);
      need(k.credentialThreshold === 4 && JSON.stringify(k.keyIndexes) === '[0,1,2,3]' && (k.accountThreshold ?? 1) === 1, `attack escrow on chain: threshold ${k.credentialThreshold}, keys ${k.keyIndexes}`);
      return `${V3_ATTACK_CASES.length} cases refused on ${escrow.slice(0, 8)}… (chain: threshold 4, keys 0..3)`;
    } },
    { id: 'L20', text: `Custody v3 hosted release ${DEPLOYMENT.v3ReleaseTask}: the escrow on chain has exactly 4 keys and threshold 4, and the wage was released by keys 0,1,2,3`, run: async () => {
      const p = await http(`${L.api}/proof/${DEPLOYMENT.v3ReleaseTask}`); need(p.status === 200 && p.json?.status === 'released', `/proof answered ${p.status} ${p.json?.status}`);
      need(p.json.escrow?.custodyVersion === 3, '/proof does not say custody v3');
      need(JSON.stringify(Object.values(p.json.escrow.keyRoles ?? {})) === JSON.stringify(['worker', 'workerB', 'verifierA', 'verifierB']), '/proof key roles are not worker, workerB, verifierA, verifierB');
      const rel = await okTx(p.json.txs.release.hash); need(rel.ok, 'the release is not a successful transfer on chain');
      const s = await chain.signers(p.json.txs.release.hash); need(JSON.stringify(s?.senderKeyIndexes) === '[0,1,2,3]', `release signer set is ${JSON.stringify(s?.senderKeyIndexes)}`);
      const e = await chain.keys(p.json.escrow.account);
      need(e.credentialThreshold === 4 && JSON.stringify(e.keyIndexes) === '[0,1,2,3]' && (e.accountThreshold ?? 1) === 1, `escrow on chain: threshold ${e.credentialThreshold}, keys ${e.keyIndexes}`);
      return `escrow ${p.json.escrow.account.slice(0, 8)}…: threshold 4, keys 0..3; release ${short(p.json.txs.release.hash)} by 0,1,2,3`;
    } },
    // hooks: they run once the API (or a sample file) carries the facts; until then they report SKIP and never change the exit code
    { id: 'L21', hook: true, text: 'Worker keys made in the worker\'s own browser (hook: needs /health.browserKeysRun)', run: async () => {
      const h = await http(L.api + '/health'); const b = h.json?.browserKeysRun; if (!b?.task) throw new Skip('not wired yet: /health has no browserKeysRun');
      const p = await http(`${L.api}/proof/${b.task}`); need(p.status === 200 && p.json?.escrow?.custodyVersion === 3, `/proof/${b.task} is not a custody v3 task`);
      const rel = link(p.json.txs?.release); need(rel, 'no release'); const s = await chain.signers(rel); need(JSON.stringify(s?.senderKeyIndexes) === '[0,1,2,3]', 'release not signed by keys 0,1,2,3');
      return `task ${b.task}: release ${short(rel)} by keys 0,1,2,3`;
    } },
    { id: 'L22', hook: true, text: 'Owner consent chain: QHC1 consent from the registry owner, fund memo QHF1:<consent tx>, receipt names the consent (hook: needs /health.consentRun)', run: async () => {
      const h = await http(L.api + '/health'); const c = h.json?.consentRun; if (!c?.task) throw new Skip('not wired yet: /health has no consentRun');
      const p = await http(`${L.api}/proof/${c.task}?live=0`); need(p.status === 200, `/proof/${c.task} answered ${p.status}`);
      const r = await consentChecks(p.json, chain, httpGet(http)); need(r.used, `task ${c.task} carries no consent tx`);
      const bad = r.checks.filter(x => !x.ok); need(bad.length === 0, bad.map(x => x.name).join('; ').slice(0, 200));
      return `task ${c.task}: ${r.checks.length} consent links verified`;
    } },
    { id: 'L23', hook: true, text: 'Registry sample: badge verdicts of a sample of registered agents (hook: needs --registry-sample <file> from `registry --sample`)', run: async () => {
      const s: any = d.registrySample; if (!s) throw new Skip('no --registry-sample file given');
      need(Array.isArray(s.results) && s.results.length > 0, 'sample file has no results');
      const n = (v: string) => s.results.filter((r: any) => r.verdict === v).length;
      need(s.results.some((r: any) => String(r.token) === DEPLOYMENT.agentToken && r.verdict === 'valid'), `token ${DEPLOYMENT.agentToken} is not valid in the sample`);
      return `${s.results.length} tokens on ${s.network}: ${n('valid')} valid, ${n('invalid')} invalid, ${n('unknown')} unknown`;
    } },
  ];
  return claims;
}
/** The 21 claims of the testnet deployment (L1-L20 with L7b); C0 is the control, L21-L23 are hooks. */
export const CLAIM_IDS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L7b', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16', 'L17', 'L18', 'L19', 'L20'];

export async function runClaims(d: ClaimsDeps, o: { concurrency?: number; perClaimMs?: number; only?: string[] } = {}): Promise<Row[]> {
  const defs = defineClaims(d).filter(c => !o.only?.length || o.only.includes(c.id));
  const rows: Row[] = new Array(defs.length); let next = 0;
  const one = async (c: ClaimDef): Promise<Row> => {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Unknown(`no answer within ${Math.round((o.perClaimMs ?? 80_000) / 1000)} s`)), o.perClaimMs ?? 80_000); });
    try { return { id: c.id, verdict: 'PASS', claim: c.text, detail: await Promise.race([c.run(), limit]) }; }
    catch (e) {
      if (e instanceof Skip) return { id: c.id, verdict: 'SKIP', claim: c.text, detail: e.message };
      const unknown = e instanceof Unknown || isNetworkError(e);
      const msg = String((e as Error)?.message ?? e).replace(/[0-9a-f]{64}/gi, h => short(h)).slice(0, 300);
      return { id: c.id, verdict: unknown ? 'UNKNOWN' : 'FAIL', claim: c.text, detail: unknown && !(e instanceof Unknown) ? 'network error, not a failure of the claim: ' + msg : msg };
    } finally { clearTimeout(timer); }
  };
  const worker = async () => { while (next < defs.length) { const i = next++; rows[i] = await one(defs[i]!); } };
  await Promise.all(Array.from({ length: Math.min(o.concurrency ?? 5, defs.length) }, worker));
  return rows;
}

export function summarize(rows: Row[]) {
  const n = (v: Verdict) => rows.filter(r => r.verdict === v).length;
  return { claims: rows.filter(r => CLAIM_IDS.includes(r.id)).length, pass: n('PASS'), fail: n('FAIL'), unknown: n('UNKNOWN'), skip: n('SKIP') };
}
export function formatRows(rows: Row[]): string[] {
  const w = Math.max(...rows.map(r => r.id.length));
  return rows.flatMap(r => [`${r.verdict.padEnd(7)} ${r.id.padEnd(w)}  ${r.claim}`, `${' '.repeat(9 + w)}${r.detail}`]);
}
