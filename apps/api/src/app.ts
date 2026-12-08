import { Hono } from 'hono';
import { ZodError } from 'zod';
import { safeErr } from '@qhands/chain';
import { HandsError } from './errors.js';
import { IllegalTransition } from './status.js';
import type { Hands } from './service.js';
import { SplitVerifier } from './verifier-client.js';
import { mountDemoRoutes, type DemoRouteDeps } from './demo/routes.js';
import { mountConsentRoutes, type ConsentRouteDeps } from './consent-routes.js';
import { mountHistoryRoutes } from './history-routes.js';
import { mountFunnelRoutes } from './funnel/routes.js';

/** The one real Browser Wallet run on production (task T-6b49fdfa8c), every value a testnet transaction at https://ccdexplorer.io/testnet/transaction/<hash>. The live-camera proof step was not done on that task. */
const WALLET_RUN_EVIDENCE = {
  task: 'T-6b49fdfa8c', worker: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3', workerIs: 'TEAM DEMO account from the team\'s own test identity', cameraProofDone: false,
  v1RequestAnchor: '543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b', auditAnchor: 'c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7',
  recordWorker: '48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e', recordWorkerFacts: 'residence US, valid to 2027-03-04',
  walletSignedSponsoredAccept: 'bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d', walletSignedSponsoredAcceptFacts: 'worker account holds 0 CCD',
  escrowFunded: 'f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162',
  cameraProofNote: 'Not on T-6b49fdfa8c. The same V&A-recorded worker completed the live camera proof and was paid on T-2fd68914ac (phoneRun below).',
} as const;
/** The wallet-worker run with the live camera photo and payout (custody v1, 4 keys threshold 3): photo on a separate phone through a capture link bound to the worker's signed hand-over. */
const PHONE_RUN_EVIDENCE = {
  task: 'T-2fd68914ac', custody: 'v1 (4 keys, threshold 3; posted before custody v2 went live)', worker: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3', workerIs: 'the V&A-recorded worker of the Browser Wallet run (team identity)',
  cameraProofDone: true, paidOut: true, photoOn: 'a separate device (phone) through a one-time capture link bound to the worker\'s signed hand-over',
  accept: 'f39af5219e688dd2b9fdf3c63fa3b254966d4c1bc1854115fe7f4dd920489bbd', fund: '5e41f42cb4251c85c2ae3d55c143c4a66373f84b17d1122bc715d89a3bab95c0', agentToAgentPhotoCheck: '79c30c3dd93dbcb037986fde63bb07155d62b62fd5e88f968a6d24ac2e0a0f2b',
  submitProof: 'c5845cf5641e7603ce77ed617ee91ae3490322f386a2eb482d4e6aa9c3dc4aed', attest: 'f7e3210a6dee4d9c522b30a4d1e2fd364ca1b296dc5c2d598d5b8564d55db9e9', release: '25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8', anchor: 'a487bca5e77ffeaf08173d87f157bad24879882e77e451f5b85d816d900234b4',
} as const;

/** The paying agent account (the sender of x402 payments and escrow funding) holds 0 CCD: its CCD was moved to the sponsor in one sponsored transaction (scripts/drain-payer-ccd.ts). */
const PAYER_ZERO = { account: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ', ccd: '0', tx: '5ac430ef9dcc37b4e62e20a8bc492a62a063c348fd3b9fb08fd0c99c93b03f7d', note: 'The payer pays only in the EUDemo PLT token; every fee is paid by the sponsor. Re-check: wallet-proxy /v0/accBalance/<account> reads accountAmount 0.' } as const;

/** The three Verify & Access V1 presentations made through a real Browser Wallet, each a request anchor (VRA) and an audit anchor (VAA) on testnet. All three are team accounts; the business one comes from the simulated Test IDP (Business). */
const VA_PROOFS = {
  worker: { vra: '543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b', vaa: 'c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7', proves: '18+ and country of residence of the worker account' },
  owner: { vra: '67754d55d6cf2959cdd3320eb4403bc0caf827408efeecc941630187d07bbd45', vaa: '791e59ebc02b7707ebed97bb473723bbed82bdef83e930b07943e08479e710fd', binding: '8831b0cd7ac2e1d6033b874bff54f73912d2666e3c32684c7af7fde4f0a14981', proves: 'who owns agent 1716 (QHO1 binding)' },
  business: { vra: '76b4636d5ea04cf4c6f9e90df36d65b1f3ed68c27a5477674e4185dc6c6ff755', vaa: '13636efcb8b3f336dc73f02da6bc8612f2121b46beb08d0d9ba00fd036409e09', binding: '8f7da18f561fde5eb975bf25584c2f88cf8fd6358641cfa20db831c43e3ad656', proves: 'legal name QHands (DK) controls agent 1716, issuer is the simulated Test IDP (Business)' },
} as const;

/** The self-custody custody v2 run: the worker's two escrow keys were made in the browser of the team's V&A-recorded worker account (never sent to a server); the photo came from the owner's phone. */
const SELF_CUSTODY_RUN_EVIDENCE = {
  task: 'T-35c9f4f4d8', custody: 'v2 (5 keys, threshold 4; worker key 1 and worker key B made in the worker browser, only public keys sent)', worker: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3',
  workerIs: 'the V&A-recorded worker account of the team identity, driven from the team box browser wallet (not an outside user)', photoOn: 'the owner\'s phone, through a one-time capture link bound to the worker\'s signed hand-over', worker0CcdFeesSponsored: true, paidOut: true,
  accept: '22d6f6200bba09bb1e9ee2306adc8ba3e13372ea888de386a2beda1e195d4986', fund: '27091d9b9f7548603da1f70229f5683afaeaec954a5577b66d12efce722bd1e6', agentToAgentPhotoCheck: '46d97e8abb33a7600c27bde233f090d93800ac8606e8096614b6be04f9d402e2',
  submitProof: '598e22b977404ffa925cc751202f8fa000b8be61f0304232e770c383d5f1ec7c', attest: '13876f3633695088c54906e6e7447c6a201a0672978709b40c6e636fe928f68b', release: 'baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310', anchor: 'e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16',
  releaseSignedByKeys: [1, 2, 3, 4],
} as const;

/** HTTP surface. Agent and worker calls carry a per-task key in `x-agent-key` / `x-worker-key` (M1 capability tokens, returned once at post/accept). */
/** Which commit this API runs (Render sets RENDER_GIT_COMMIT) and when this process started. */
const API_BUILD = { commit: process.env.RENDER_GIT_COMMIT ?? null, startedAt: new Date().toISOString() };

export function createApp(h: Hands, extra?: DemoRouteDeps, consent?: ConsentRouteDeps) {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof HandsError) return c.json({ error: err.code, message: err.message, ...err.extra }, err.httpStatus as 400);
    if (err instanceof IllegalTransition) return c.json({ error: 'illegal_transition', message: err.message }, 409);
    if (err instanceof ZodError) return c.json({ error: 'bad_request', message: 'Invalid input.', issues: err.issues.slice(0, 8).map(i => ({ path: i.path.join('.'), message: i.message })) }, 400);
    return c.json({ error: 'internal', message: safeErr(err) }, 500);
  });

  const key = (c: { req: { header(n: string): string | undefined } }, n: 'x-agent-key' | 'x-worker-key' | 'x-arbiter-key') => c.req.header(n);
  const json = async (c: { req: { json(): Promise<unknown> } }) => { try { return await c.req.json(); } catch { throw new HandsError('bad_json', 400, 'Body must be JSON.'); } };

  // the REST endpoint named in the agent card (https://qhands.vercel.app/api) lands here
  app.get('/', c => c.json({ service: 'QHands REST API (Concordium testnet, EUDemo test token)', health: '/api/health', proof: '/api/proof/<taskId>', sampleArt12Record: 'https://qhands.vercel.app/records/art12-sample-T-f73e0c2780.json', attacks: '/api/demo/attacks', mcp: 'https://qhands-api.onrender.com/mcp', docs: 'https://qhands.vercel.app/judges' }));
  app.get('/health', c => c.json({ ok: true, build: API_BUILD, escrowVerifiers: h.verifier instanceof SplitVerifier ? 'two separate services: verifier A holds escrow key A, verifier B holds escrow key B (own host, own HMAC secret, no database); a release or refund needs a signature from each' : 'one verifier service holds both escrow keys (verifier B is not deployed yet)', photoContentChecks: 'before 1716 pays agent 1722 for a phone photo: OCR reads the nonce word in the frame, no earlier task used the same or a near-identical picture (64-bit perceptual hash), provenance (not a project sample, no editing-software marker); any failure refuses the payment', identityAtRelease: 'at release the worker record is re-read from the policy contract, the Verify & Access audit transaction is read again from the chain, and the result is anchored with its time (QHI1); a new V&A presentation is only requested on renewal (limit 3 per account per UTC day)', service: 'hands-api', network: 'concordium-testnet', workerVerification: h.verifier.createV1Request ? 'Verify & Access V1 (18+, country of residence) is wired. It has run live three times through a real Browser Wallet on team test accounts, each with a request and an audit anchor on chain: the worker (T-6b49fdfa8c), the agent owner (token 1716) and the business behind the owner (legal name proof from a simulated test issuer). Evidence below and in `verifyAccessProofs`. The no-wallet demo uses labelled TEAM DEMO records, which are not identity verification. No outside users yet.' : 'DEV allow-list (no V1 verifier wired)', walletRunEvidence: WALLET_RUN_EVIDENCE, phoneRun: PHONE_RUN_EVIDENCE, selfCustodyRun: SELF_CUSTODY_RUN_EVIDENCE, verifyAccessProofs: VA_PROOFS, payerCcdZero: PAYER_ZERO, hires: ['agent hires a verified human (custody v3 is the default: 4-key escrow with no hirer key; the older shapes are v2 escrow: 5 keys, threshold 4; tasks posted before v2 keep the 4-key, threshold-3 escrow)', 'agent hires a verified agent (x402)'], custody: 'custody v3 (the default for new tasks): 4 keys (the two worker keys, verifier A, verifier B), threshold 4, NO hirer key on the escrow; the worker browser pre-signs the fixed no-show refund with both keys at accept and the hosted sweeper completes it after deadline + 24 h with both verifier services. Honest limits: on the hosted demo the worker is a labelled TEAM DEMO account, so the team holds those worker keys; the hirer approval is checked by verifier A against the key announced at hire (a policy input, not a custody key); the worker and both verifier services colluding could still move a wage at protocol level. Custody v2 tasks keep 5 keys, threshold 4, and custody v1 tasks 4 keys, threshold 3; for those, E4b stays open' }));

  app.get('/agent-challenge', c => { const t = c.req.query('agentToken'), a = c.req.query('account'); if (!t || !a) throw new HandsError('bad_request', 400, 'agentToken and account are required.'); return c.json(h.issueChallenge(t, a)); });
  app.post('/tasks', async c => c.json(await h.createTask(await json(c)), 201));
  app.get('/tasks/nearby', c => {
    const lat = Number(c.req.query('lat')), lon = Number(c.req.query('lon')), km = Number(c.req.query('radiusKm') ?? 25);
    if (![lat, lon, km].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HandsError('bad_request', 400, 'lat and lon are required numbers.');
    return c.json({ tasks: h.nearby(lat, lon, km) });
  });
  app.get('/tasks/:id', c => c.json({ task: h.view(h.taskRow(c.req.param('id'))) }));
  // the worker client seals the photo to this key (public, read-only)
  app.get('/tasks/:id/seal-key', c => c.json({ agentKemPublicKey: h.taskRow(c.req.param('id')).agentKemPublicKey, suite: 'ml_kem768_x25519+aes-256-gcm' }));
  app.get('/records/:id/art12.json', c => c.json(h.art12(c.req.param('id'), key(c, 'x-agent-key'))));
  app.get('/tasks/:id/who', async c => c.json(await h.who(c.req.param('id'))));
  app.get('/tasks/:id/events', c => c.json({ events: h.taskEvents(c.req.param('id')) }));
  app.post('/tasks/:id/accept', async c => c.json(await h.accept(c.req.param('id'), (await json(c)) as never)));

  app.get('/tasks/:id/pending', async c => {
    const role = c.req.query('role');
    if (role !== 'agent' && role !== 'worker') throw new HandsError('bad_request', 400, 'role must be agent or worker.');
    return c.json({ pending: await h.pending(c.req.param('id'), role, key(c, role === 'agent' ? 'x-agent-key' : 'x-worker-key')) });
  });
  app.post('/tasks/:id/signatures', async c => {
    const body = (await json(c)) as { role?: string; actionId: string; signature: string };
    const role = body.role;
    if (role !== 'agent' && role !== 'worker') throw new HandsError('bad_request', 400, 'role must be agent or worker.');
    return c.json(await h.submitSignature(c.req.param('id'), role, key(c, role === 'agent' ? 'x-agent-key' : 'x-worker-key'), body));
  });

  app.post('/tasks/:id/wallet-sent', async c => c.json(await h.walletSent(c.req.param('id'), key(c, 'x-worker-key'), (await json(c)) as never)));
  app.post('/tasks/:id/wallet-tx', async c => c.json(await h.walletTxFound(c.req.param('id'), (await c.req.json().catch(() => ({}))) as never)));

  app.post('/tasks/:id/proof', async c => c.json(await h.submitProof(c.req.param('id'), key(c, 'x-worker-key'), await json(c)), 201));
  app.get('/tasks/:id/sealed-proof', c => c.json(h.sealedProof(c.req.param('id'), key(c, 'x-agent-key'))));
  app.post('/tasks/:id/approve', async c => c.json(await h.approve(c.req.param('id'), key(c, 'x-agent-key'), await c.req.json().catch(() => ({})) as never)));
  app.post('/tasks/:id/reject', async c => { const b = (await json(c)) as { reason?: string; disputeSig?: string }; return c.json(h.reject(c.req.param('id'), key(c, 'x-agent-key'), b.reason ?? '', typeof b.disputeSig === 'string' ? b.disputeSig : undefined)); });
  app.post('/tasks/:id/resolve', async c => { const b = (await json(c)) as { outcome?: string }; if (b.outcome !== 'release' && b.outcome !== 'refund') throw new HandsError('bad_request', 400, 'outcome must be release or refund.'); return c.json(await h.resolve(c.req.param('id'), key(c, 'x-arbiter-key'), b.outcome)); });
  app.post('/tasks/:id/anchor', async c => c.json({ task: await h.anchorReceipt(c.req.param('id')) }));
  app.post('/admin/sweep', async c => { h.requireArbiter(key(c, 'x-arbiter-key')); return c.json({ opened: await h.sweepTimeouts() }); });

  app.get('/proof/:id', async c => c.json(await h.proofPage(c.req.param('id'), c.req.query('live') !== '0')));
  // Q2 / Q3: Q-Seal attestations and the daily SLH-DSA history root
  app.get('/tasks/:id/qseals', c => c.json({ qseals: h.qsealsFor(c.req.param('id')) }));
  app.get('/history', c => c.json(h.historyDays()));
  mountHistoryRoutes(app, h); // GET /history/:date (database, then repository archive) and GET /history/:date/proof/:sealId
  app.post('/history/:date/close', async c => { h.requireArbiter(key(c, 'x-arbiter-key')); return c.json(await h.closeDay(c.req.param('date'), { anchor: c.req.query('anchor') !== '0' })); });
  app.get('/replay', async c => {
    const agent = c.req.query('agent'), date = c.req.query('date');
    if (!agent || !date) throw new HandsError('bad_request', 400, 'agent and date (YYYY-MM-DD) are required.');
    return c.json(await h.replay(agent, date));
  });
  mountConsentRoutes(app, consent);
  mountFunnelRoutes(app, h);
  if (extra) mountDemoRoutes(app, h, extra);
  return app;
}
