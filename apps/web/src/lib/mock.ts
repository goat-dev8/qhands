import { RECORDED_ATTACK_TXS, RECORDED_FILE, RECORDED_RUN as R } from './recorded';

/** Mock API for the smoke test and offline preview. Everything it returns is synthetic sample data (marked). */
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const NOW = () => new Date().toISOString();
const IN_2H = () => new Date(Date.now() + 2 * 3600_000).toISOString();

const task = (over: Record<string, unknown> = {}) => ({
  id: R.taskId, status: 'posted', agentToken: R.agentToken, agentAccount: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300,
  wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)', deadline: IN_2H(), worker: null, nonceWord: null, escrowAccount: null,
  txs: { deploy: null, fund: null, release: null, refund: null, anchor: null }, proof: null, rejectReason: null, verdict: null, receiptHash: null, anchorError: null, createdAt: NOW(), updatedAt: NOW(), ...over,
});
const done = () => task({ status: 'released', worker: R.worker, escrowAccount: R.escrow, nonceWord: 'amber-falcon-4821', txs: { ...R.txs, refund: null }, verdict: 'approved', receiptHash: R.receiptSha256, proof: { plaintextSha256: 'a'.repeat(64), ciphertextSha256: 'b'.repeat(64), submittedAt: NOW() } });

const CASES = [
  ...['agent', 'worker', 'verifierA', 'verifierB'].map(r => ({ id: `single-${r}`, group: 'One key alone (custody v1 escrow: 4 keys, threshold 3)', title: `${r === 'agent' ? 'Agent' : r === 'worker' ? 'Worker' : r === 'verifierA' ? 'Verifier A' : 'Verifier B'} key alone`, expect: 'Rejected by the node', kind: 'live check', evidenceProbe: 'E2' })),
  ...[['agent', 'worker'], ['agent', 'verifierA'], ['agent', 'verifierB'], ['worker', 'verifierA'], ['worker', 'verifierB'], ['verifierA', 'verifierB']].map(([a, b]) => ({ id: `pair-${a}-${b}`, group: 'Any two keys', title: `${a} + ${b}`, expect: 'Rejected by the node', kind: 'live check', evidenceProbe: 'E3' })),
  { id: 'agent-worker-no-verifier', group: 'The hole we closed', title: 'Agent + worker collude, no verifier', expect: 'Rejected by the node (in the earlier 2-of-3 design this moved funds)', kind: 'live check', evidenceProbe: 'E4' },
  { id: 'wrong-nonce', group: 'Refused before the chain', title: 'Wrong nonce word in the proof', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'out-of-radius', group: 'Refused before the chain', title: 'Photo taken 5.6 km from the place', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'stale-capture', group: 'Refused before the chain', title: 'Old photo, taken before the nonce was issued', expect: 'Refused, no transaction built', kind: 'live check', evidenceProbe: 'E8' },
  { id: 'invalid-agent-badge', group: 'Agent gate', title: 'Agent token with no valid badge (999999)', expect: 'HTTP 403 from POST /tasks, nothing stored', kind: 'live check', evidenceProbe: 'E9' },
  { id: 'tampered-receipt', group: 'Receipts', title: 'Receipt with the amount edited after signing', expect: 'Hybrid verification fails', kind: 'live check', evidenceProbe: 'E7' },
  { id: 'three-keys-one-verifier', group: 'Honest design finding', title: 'Agent + worker + ONE verifier key', expect: 'Accepted at protocol level (service policy requires both verifiers)', kind: 'recorded tx', evidenceProbe: 'E4b' },
  { id: 'release-correct-set', group: 'The positive path', title: 'Verifier A + B + worker release the wage', expect: 'Accepted, worker holds 0 CCD', kind: 'recorded tx', evidenceProbe: 'E5' },
];
const VERDICT: Record<string, string> = {
  'wrong-nonce': 'wrong_nonce: The nonce word does not match the one issued for this task.', 'out-of-radius': 'out_of_radius: Capture location is 5563 m from the place, the radius is 300 m.',
  'stale-capture': 'capture_before_nonce: The photo was captured before the nonce was issued, so it cannot show the nonce.',
  'invalid-agent-badge': 'HTTP 403 agent_badge_invalid: This agent token has no valid Concordium badge: not registered.', 'tampered-receipt': 'Ed25519 INVALID, ML-DSA-65 INVALID: both signatures invalid',
};
/** Same rule as the API (apps/api/src/demo/attack.ts mechanismOf): recorded, else local for these six, else network. */
const LOCAL_IDS = new Set(['wrong-nonce', 'out-of-radius', 'stale-capture', 'invalid-agent-badge', 'payee-not-registry-wallet', 'tampered-receipt']);
const mechanism = (c: { id: string; kind: string }) => c.kind === 'recorded tx' ? 'recorded' : LOCAL_IDS.has(c.id) ? 'local' : 'network';
const MOCK_CASES = CASES.map(c => ({ ...c, mechanism: mechanism(c) }));
const attack = (id: string) => {
  const c = CASES.find(x => x.id === id)!; const rec = c.kind === 'recorded tx';
  const txs = id === 'three-keys-one-verifier' ? [{ label: 'agent+worker+verifierA moves 0.01 EUDemo', ...RECORDED_ATTACK_TXS.threeKeysOneVerifier }] : id === 'release-correct-set' ? [{ label: 'release 1.5 EUDemo', ...RECORDED_ATTACK_TXS.releaseCorrectSet }] : [];
  const node = 'node_rejected INVALID_ARGUMENT RpcError [INVALID_ARGUMENT]: Verification failed';
  const text = rec ? `Recorded on testnet, not re-run: ${txs.map(t => t.hash.slice(0, 10) + '…').join(', ')}.` : VERDICT[id] ?? node;
  return { case: id, title: c.title, kind: c.kind, mechanism: mechanism(c), pass: true, verdict: rec ? 'recorded' : /nonce|radius|capture/.test(id) ? 'refused' : 'rejected by node', verdictText: text, dryRun: !rec, movedFunds: false, ms: 120, at: new Date().toISOString(),
    source: 'MOCK API MODE: synthetic sample verdict, not a live check',
    checks: !rec && c.id.match(/^(single|pair|agent-worker)/) ? [{ label: 'honest header', verdictText: node, pass: true }, { label: 'header claims 3 signatures', verdictText: node, pass: true }] : undefined,
    evidence: { file: RECORDED_FILE, probe: c.evidenceProbe, status: 'pass', txs } };
};

interface MockJob { id: string; start: number }
const jobs = new Map<string, MockJob>();
const STEPS = [['hire', 'Agent hires a human'], ['who', "Check who's behind the agent"], ['accept', 'Worker accepts'], ['escrow', 'Escrow account created (5 keys, threshold 4)'], ['locked', 'Wage locked in escrow'], ['proof', 'Live proof sealed to the agent'], ['verify', 'Agent pays agent 1722 over x402 to check the photo hash'], ['approve', 'Agent opens the proof and approves'], ['release', 'Wage released (worker keys 1 + 4, verifier A + B)'], ['anchor', 'Signed receipt anchored on chain'], ['replay', 'Replay: every check recomputed from the chain']] as const;
const TXK: Record<string, keyof typeof R.txs> = { escrow: 'deploy', locked: 'fund', release: 'release', anchor: 'anchor' };
const STEP_MS = 450;
function mockJob(j: MockJob) {
  const el = Date.now() - j.start; const n = Math.min(STEPS.length, Math.floor(el / STEP_MS));
  return {
    id: j.id, label: 'MOCK API MODE: replay of synthetic sample data (no chain call is made)', state: n >= STEPS.length ? 'done' : 'running', startedAt: new Date(j.start).toISOString(), elapsedMs: Math.min(el, STEPS.length * STEP_MS), taskId: R.taskId,
    steps: STEPS.map(([key, label], i) => ({ key, label, status: i < n ? 'done' : i === n ? 'running' : 'pending', elapsedMs: i < n ? R.elapsedMs[i] : undefined, tx: i < n && TXK[key] ? R.txs[TXK[key]] : undefined, detail: i < n ? 'SYNTHETIC sample' : undefined })),
    team: { label: 'TEAM DEMO', agentToken: R.agentToken, agentAccount: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ', workerAccount: R.worker },
  };
}

const who = () => ({ taskId: R.taskId, agentToken: R.agentToken, ownerAccount: R.owner, badge: { state: 'valid', reason: 'registered, active, card hash matches chain', checks: { registered: true, active: true, cardServed: true, hashMatchesChain: true, badgeBlockNamesToken: true, ownerMatches: true } }, cardHashMatch: true, cardSha256: 'c'.repeat(64), registeredAt: '2026-11-25T10:00:00Z', registryAgeDays: 8, pqKeyHash: null, controls: { identityOwner: { account: R.owner }, signer: { account: R.owner, pqKeyHash: null }, paymentWallet: { account: R.owner, separateFromOwner: false } }, note: 'MOCK API MODE: synthetic sample values.' });

export async function mockFetch(path: string, init: RequestInit): Promise<Response> {
  const u = new URL(path, 'http://mock.local'); const p = u.pathname; const m = init.method ?? 'GET';
  await new Promise(r => setTimeout(r, 40));
  if (p === '/demo/status') return json({ network: 'concordium-testnet', label: 'TEAM DEMO', team: { agentToken: R.agentToken, agentAccount: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ', workerAccount: R.worker, note: 'Team-run accounts on testnet. Not outside users.' }, limit: { perDay: 20, usedToday: jobs.size, leftToday: 20 - jobs.size, resetsAt: new Date(Date.now() + 3600_000).toISOString() }, activeJobId: null, recent: [] });
  if (p === '/demo/run' && m === 'POST') { const id = 'D-mock' + jobs.size; const j = { id, start: Date.now() }; jobs.set(id, j); return json({ jobId: id, job: mockJob(j) }, 202); }
  const run = p.match(/^\/demo\/run\/(.+)$/); if (run) { const j = jobs.get(run[1]); return j ? json({ job: mockJob(j) }) : json({ error: 'job_not_found', message: 'No such demo run.' }, 404); }
  if (p === '/demo/attacks') return json({ cases: MOCK_CASES, split: { network: MOCK_CASES.filter(c => c.mechanism === 'network').length, local: MOCK_CASES.filter(c => c.mechanism === 'local').length, recorded: MOCK_CASES.filter(c => c.mechanism === 'recorded').length, liveCases: MOCK_CASES.filter(c => c.kind === 'live check').length }, evidence: RECORDED_FILE, note: 'MOCK API MODE: nothing here is a live check.' });
  const at = p.match(/^\/demo\/attack\/(.+)$/); if (at && m === 'POST') return CASES.some(c => c.id === at[1]) ? json(attack(at[1])) : json({ error: 'unknown_case', message: 'No such attack case.' }, 404);
  if (p === '/demo/task' && m === 'POST') return json({ taskId: R.taskId }, 201);
  if (p === '/tasks/nearby') return json({ tasks: [{ ...task(), distanceM: 420, escrow: 'created when a worker accepts' }, { ...task({ id: 'T-mock-2', question: 'Photograph the queue length at the bakery door.', wageMicro: '2500000', wage: '2.500000 EUDemo (test wage token)', place: { lat: 55.6781, lon: 12.5611, label: 'Test place 2 (synthetic, mock mode)' } }), distanceM: 910, escrow: 'created when a worker accepts' }] });
  if (p === '/tasks' && m === 'GET') return json({ tasks: [done()] });
  const sealKey = p.match(/^\/tasks\/([^/]+)\/seal-key$/); if (sealKey) return json({ agentKemPublicKey: '00'.repeat(1216), suite: 'ml_kem768_x25519+aes-256-gcm' });
  const w = p.match(/^\/tasks\/([^/]+)\/who$/); if (w) return json(who());
  const esc = p.match(/^\/tasks\/([^/]+)\/escrow$/); if (esc) return json({ account: R.escrow, exists: true, ccd: '0.000000', eudemo: '100.000000', eudemoMicro: '100000000', wageMicro: R.wageMicro, source: 'MOCK API MODE: synthetic balance', readAt: NOW(), note: 'recorded' });
  const t = p.match(/^\/tasks\/([^/]+)$/); if (t && t[1].startsWith("T-mock-fund")) return json({ task: task({ id: t[1], status: "escrow_funded", worker: localStorage.getItem("hands.worker.account"), escrowAccount: R.escrow, nonceWord: "amber-falcon-4821", txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: null, refund: null, anchor: null } }) });
  if (t) return json({ task: t[1] === R.taskId ? done() : task({ id: t[1] }) });
  const proof = p.match(/^\/proof\/(.+)$/); if (proof) return json({ taskId: R.taskId, status: 'released', agentToken: R.agentToken, ownerAccount: R.owner, wage: '1.000000 EUDemo (test wage token)', escrow: { account: R.escrow, design: '4 keys [agent, worker, verifierA, verifierB], credential threshold 3, account threshold 1' }, txs: done().txs, hashes: { proofPlaintextSha256: 'a'.repeat(64), proofCiphertextSha256: 'b'.repeat(64), receiptSha256: R.receiptSha256, anchoredData: '484e4431' + R.receiptSha256 }, signerSets: { release: [1, 2, 3], source: 'recorded by the service' }, receipt: null, sealed: 'The photo is encrypted to the agent.', limits: ['Testnet only.'], chain: { releaseSignerSet: { blockHash: 'ff8bf750', senderKeyIndexes: [1, 2, 3], sponsorKeyIndexes: [0] }, anchor: { found: true, matches: true }, bogusHashControl: { tested: '484e4431' + 'e'.repeat(64), matchesChain: false, expected: false, pass: true }, receiptHashEqualsAnchor: null } });
  if (p === '/replay') return json({ agent: R.agentToken, date: u.searchParams.get('date'), tasks: [{ taskId: R.taskId, status: 'released', allOk: true, lines: R.replay.map(c => ({ check: c, ok: true })) }], allOk: true, note: 'MOCK API MODE: RECORDED from E8.' });
  const ag = p.match(/^\/agents\/(\d+)$/); if (ag) return json({ agentToken: ag[1], stats: { released: 1 }, tasks: [done()], note: 'MOCK API MODE' });
  const wk = p.match(/^\/worker\/(.{50})$/); if (wk) return json({ account: wk[1], verification: { level: 'DEV', ok: true, label: 'DEV allow-list (not identity verification)', reason: null }, balance: { exists: true, ccd: '0.000000', eudemo: '102.500000', allowListed: true }, balanceSource: 'MOCK API MODE: synthetic balance', tasks: [{ ...done(), receipt: null }] });
  if (p === '/worker/verification/request') return json({ status: 'pending', reason: 'verifier not wired: planned for M3 (mock mode)', level: 'DEV' }, 501);
  if (p === '/evidence/latest') return json({ file: RECORDED_FILE, startedAt: '2026-12-03T18:33:04.685Z', network: 'concordium-testnet', sponsorCcdSpent: '66.48', txCount: 13, aborted: ['aborted-run1-2026-12-03T18-04-53Z.json'], others: [], readmeProven: null, probes: [
    { id: 'E8', title: 'Full loop: MCP client hires, scripted worker accepts and submits a proof photo, agent approves, wage lands, receipt anchored, replay is all checks', claim: '', status: 'pass', checks: { pass: 24, total: 24 }, txs: Object.entries(R.txs).map(([label, x]) => ({ label, ...x })) },
    { id: 'E3', title: 'Every 2-key pair is rejected (all 6 pairs)', claim: '', status: 'pass', checks: { pass: 13, total: 13 }, txs: [] } ] });
  return json({ error: 'mock_unhandled', message: `Mock API mode has no answer for ${m} ${p}.` }, 404);
}
