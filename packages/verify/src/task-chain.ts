/**
 * Chain checks of one task, re-derived from the node (wallet-proxy REST for transaction reads when the node cannot answer):
 * the refund chain of a refunded task, and the owner-consent links when a task carries a consent transaction.
 */
import * as sdk from '@concordium/web-sdk';
import { isNetworkError, BADGE_REST, NETWORKS, tokenAddress, parseContract, type ChainReader, type TxRead } from './chain.js';
import { CUSTODY_DESIGNS } from './chain-read.js';

/** skip = the check could not run (the node was not reachable); it is neither a pass nor a failure. */
export type Check = { name: string; ok: boolean; detail?: string; skip?: string };
export type HttpGet = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const POLICY_STATUSES = ['Posted', 'Accepted', 'ProofSubmitted', 'Released', 'Refunded'] as const;
export const CONSENT_PREFIX_HEX = Buffer.from('QHC1').toString('hex');
const short = (h: string | null | undefined) => (h ? `${h.slice(0, 10)}…` : 'none');
const link = (x: any): string | null => (typeof x === 'string' ? x : x?.hash ?? null);

/** Pure: the fields of qhands_policy.view_task this tool needs (status, escrow, wage, worker). */
export function parseViewTask(hex: string) {
  const b = Buffer.from(hex, 'hex'); let p = 0; const rd = (n: number) => { const s = b.subarray(p, p + n); p += n; return s; };
  const acc = (x: Buffer) => sdk.AccountAddress.fromBuffer(x as any).address;
  const agentToken = rd(8).readBigUInt64LE().toString(); rd(32);
  const escrow = acc(rd(32)); const wage = rd(8).readBigUInt64LE().toString(); rd(8); rd(2);
  const worker = rd(1)[0] ? acc(rd(32)) : null;
  const status = POLICY_STATUSES[rd(1)[0]!] ?? 'Unknown';
  return { agentToken, escrow, wage, worker, status };
}
const u64le = (n: string | number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b.toString('hex'); };

/** Parses "1.000000 EUDemo" (6 decimals) into micro units. */
export function wageMicro(w: unknown): string | null {
  const m = /^(\d+)(?:\.(\d{1,6}))?/.exec(String(w ?? '')); if (!m) return null;
  return (BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'))).toString();
}

/** Runs a node-only read; on a network error the check is skipped with the reason, never failed. */
async function nodeOnly(name: string, fn: () => Promise<Check | Check[]>): Promise<Check[]> {
  try { const r = await fn(); return Array.isArray(r) ? r : [r]; }
  catch (e) {
    if (isNetworkError(e)) return [{ name, ok: true, skip: 'node not reachable: ' + String((e as Error).message ?? e).slice(0, 80) }];
    return [{ name, ok: false, detail: String((e as Error).message ?? e).slice(0, 160) }];
  }
}
async function tx(chain: ChainReader, hash: string): Promise<TxRead> { return chain.tx(hash); }

/**
 * Refunded task, verified by its refund chain: attest_refund on the policy contract (status Refunded), refund memo QHR3:<task> (custody v3)
 * or HND1A:<attest tx> (v1/v2), recipient = the account that funded the escrow, amount = wage, signed by keys 0,1,2,3 (v3).
 */
export async function refundChecks(page: any, chain: ChainReader): Promise<Check[]> {
  const out: Check[] = [];
  const version = Number(page.escrow?.custodyVersion ?? 1) as 1 | 2 | 3;
  const escrow: string = page.escrow?.account ?? page.escrowAccount;
  const refundTx = link(page.txs?.refund); const fundTx = link(page.txs?.fund);
  const attestTx = link(page.txs?.attestRefund) ?? link(page.policy?.txs?.attestRefund) ?? link(page.policy?.txs?.attest);
  const contract: string | undefined = page.policy?.contract;
  if (!refundTx) return [{ name: 'a refund transaction is recorded', ok: false }];
  if (!fundTx) return [{ name: 'a fund transaction is recorded', ok: false }];
  if (!attestTx || !contract) return [{ name: 'an attest_refund transaction and policy contract are recorded', ok: false }];
  const [r, f, a] = await Promise.all([tx(chain, refundTx), tx(chain, fundTx), tx(chain, attestTx)]);
  out.push({ name: 'chain: refund transaction is finalized and succeeded', ok: r.found && r.ok, detail: `${short(refundTx)} via ${r.source}` });
  const t = r.transfers.length === 1 ? r.transfers[0]! : undefined;
  out.push({ name: 'chain: the refund moves the wage out of the task escrow', ok: !!t && t.from === escrow && BigInt(t.amountMicro) > 0n, detail: t ? `${t.amountMicro} micro from ${short(t.from)}` : `${r.transfers.length} transfers` });
  const into = f.transfers.filter(x => x.to === escrow);
  out.push({ name: 'chain: the fund transaction paid the escrow exactly once', ok: f.found && f.ok && into.length === 1, detail: short(fundTx) });
  const funder = into[0]?.from;
  out.push({ name: 'chain: refund recipient = the account that funded the escrow', ok: !!t && !!funder && t.to === funder, detail: `funder ${short(funder)}, recipient ${short(t?.to)}` });
  out.push({ name: 'chain: refund amount = fund amount', ok: !!t && !!into[0] && t.amountMicro === into[0].amountMicro, detail: t?.amountMicro });
  const wantMemo = version === 3 ? `QHR3:${page.taskId}` : `HND1A:${attestTx}`;
  out.push({ name: `chain: refund memo is ${version === 3 ? 'QHR3:<task id> (custody v3)' : 'HND1A:<attest_refund tx> (custody v1/v2)'}`, ok: t?.memo === wantMemo, detail: String(t?.memo ?? 'none').slice(0, 40) });
  const pid = page.policy?.policyTaskId ?? page.policyTaskId;
  const call = a.updates.find(u => u.contract === contract && u.receiveName === 'qhands_policy.attest_refund');
  out.push({ name: `chain: attest_refund on ${contract} succeeded`, ok: a.found && a.ok && !!call, detail: `${short(attestTx)} via ${a.source}` });
  if (call?.paramHex != null && pid != null) out.push({ name: `chain: the attest_refund parameter names policy task ${pid}`, ok: call.paramHex.startsWith(u64le(pid)) });
  if (contract !== NETWORKS.testnet.policy && contract !== NETWORKS.testnet.policyPrevious) out.push({ name: 'the policy contract is a QHands policy instance', ok: false, detail: contract });
  if (pid === undefined || pid === null) out.push({ name: 'the policy task id is recorded', ok: false });
  else {
    out.push(...await nodeOnly(`chain: view_task(${pid}) on ${contract} says Refunded, same escrow, same wage`, async () => {
      parseContract(contract);
      const v = await chain.view(contract, 'qhands_policy.view_task', u64le(pid));
      if (!v.ok || !v.returnHex) return { name: `chain: view_task(${pid})`, ok: false, detail: v.reject };
      const pt = parseViewTask(v.returnHex);
      const wageOk = !!t && pt.wage === t.amountMicro;
      return { name: `chain: view_task(${pid}) on ${contract} says Refunded, same escrow, refund amount = contract wage`, ok: pt.status === 'Refunded' && pt.escrow === escrow && wageOk, detail: `${pt.status}, wage ${pt.wage}` };
    }));
  }
  const want = version === 3 ? [0, 1, 2, 3] : null;
  out.push(...await nodeOnly('chain: refund signer set', async () => {
    const s = await chain.signers(refundTx);
    const got = s?.senderKeyIndexes ?? [];
    const ok = want ? JSON.stringify(got) === JSON.stringify(want) : got.length >= CUSTODY_DESIGNS[version].threshold;
    return { name: `chain: refund signed by ${want ? 'keys 0,1,2,3' : `at least ${CUSTODY_DESIGNS[version].threshold} escrow keys`}`, ok, detail: `keys ${got.join(',') || 'none'}` };
  }));
  out.push(...await nodeOnly('chain: escrow key structure', async () => {
    const k = await chain.keys(escrow); const d = CUSTODY_DESIGNS[version];
    const ok = (k.accountThreshold ?? 1) === 1 && k.credentialThreshold === d.threshold && k.keyIndexes.length === d.keys;
    return { name: `chain: escrow is custody v${version} (${d.keys} keys, threshold ${d.threshold})`, ok, detail: `threshold ${k.credentialThreshold}, keys ${k.keyIndexes.join(',')}` };
  }));
  return out;
}

/** The consent transaction of a task, wherever the proof page carries it; null when the task used none. */
export function consentOf(page: any): { tx: string; questionHash: string | null } | null {
  const rc = page.receipt?.envelope?.receipt?.consent;
  const tx = page.consent?.tx ?? page.consentTx ?? link(page.txs?.consent) ?? rc?.tx ?? null;
  if (!tx) return null;
  return { tx: String(tx), questionHash: page.consent?.questionHash ?? page.questionHash ?? rc?.questionHash ?? null };
}

/**
 * Owner-consent links, checked only when a consent transaction is present: RegisterData = "QHC1" + question hash, sent by the registry owner
 * of the agent token, the fund transfer memo is QHF1:<consent tx>, and the signed receipt carries the same consent.
 */
export async function consentChecks(page: any, chain: ChainReader, http: HttpGet, network: 'testnet' | 'mainnet' = 'testnet'): Promise<{ used: boolean; checks: Check[] }> {
  const c = consentOf(page); if (!c) return { used: false, checks: [] };
  const out: Check[] = [];
  if (!/^[0-9a-f]{64}$/.test(c.tx)) return { used: true, checks: [{ name: 'the consent transaction hash is 64 hex characters', ok: false }] };
  if (!c.questionHash || !/^[0-9a-f]{64}$/.test(c.questionHash)) out.push({ name: 'the consent question hash is recorded', ok: false });
  const ct = await chain.tx(c.tx);
  out.push({ name: 'chain: consent RegisterData = "QHC1" + question hash', ok: ct.found && ct.ok && !!c.questionHash && ct.dataHex === CONSENT_PREFIX_HEX + c.questionHash, detail: `${short(c.tx)} via ${ct.source}` });
  let owner: string | null = null; let ownerSrc = '';
  const registry = NETWORKS[network].registry;
  try { owner = (await chain.agentOf(registry, String(page.agentToken)))?.ownerAccount ?? null; ownerSrc = `registry ${registry}`; }
  catch (e) {
    if (!isNetworkError(e)) throw e;
    const r = await http(`${BADGE_REST}/v1/check-badge/${tokenAddress(page.agentToken, Number(parseContract(registry).index))}?network=${network}`);
    if (r.ok) { const j: any = await r.json(); if (j?.network === network) { owner = j?.on_chain?.owner_account ?? null; ownerSrc = 'official badge check (node not reachable)'; } }
  }
  out.push({ name: 'chain: the consent was sent by the registry owner of the agent token', ok: !!owner && ct.sender === owner, detail: `owner ${short(owner)} (${ownerSrc || 'unread'}), sender ${short(ct.sender)}` });
  const fundTx = link(page.txs?.fund);
  if (!fundTx) out.push({ name: 'a fund transaction is recorded', ok: false });
  else {
    const f = await chain.tx(fundTx); const memo = f.transfers.find(x => x.to === (page.escrow?.account ?? page.escrowAccount))?.memo ?? null;
    out.push({ name: 'chain: fund memo is QHF1:<consent tx>', ok: memo === `QHF1:${c.tx}`, detail: String(memo ?? 'none').slice(0, 24) });
  }
  const rc = page.receipt?.envelope?.receipt;
  if (!rc) out.push({ name: 'receipt consent field', ok: true, skip: `no signed receipt (status ${page.status})` });
  else out.push({ name: 'the signed receipt names the same consent tx and question hash', ok: rc.consent?.tx === c.tx && rc.consent?.questionHash === c.questionHash });
  return { used: true, checks: out };
}
