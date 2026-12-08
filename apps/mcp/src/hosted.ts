import { createServer } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { resolve } from 'node:path';
import { ROLE_CRED, IDENTITY, signDigestHex, addressForCredNumber, accountKeyHex, safeErr, roleAddress, roleSigner, signControl, roleSigningKeyHex, ConsentLedger, defaultConfig, HOSTED_CONTROL_ROLE, assertHostedNoOwnerKey } from '@qhands/chain';
import { hireAgent } from '@qhands/worker-agent';
import { buildServer, AgentSide, HandsHttp, FactoryClient, fileKeyStore, startHistoryScheduler } from '@qhands/api';
import { createMcpHandler } from './http.js';
import { mountX402 } from './x402-hosted.js';
import { mountA2aDemo } from './a2a-demo.js';
import { createA2a, createInProcessMcp } from './a2a.js';

/**
 * The hosted QHands API service: REST API, demo routes and the streamable-HTTP MCP endpoint (/mcp) on one port.
 * Secrets: role keys (QHANDS_CRED_KEY_<n>) for sponsor, agent (funding), agentPay (control, the registry agentWallet), anchor and the
 * DEMO worker only. No owner key, no seed, no identity secrets (escrow credentials are prepared by the isolated qhands-factory service).
 * The owner account is only an address here (QHANDS_CRED_ADDR_0): owner consent is checked against it, never signed with it.
 */

/**
 * The accounts and signers of the hosted API. Control of the agent token (the API control proof, post_task and the A2A identity proof)
 * is signed by the registry agentWallet (role agentPay, credential 10); escrows are funded by the agent role (credential 4).
 * Throws before reading any key when QHANDS_HOSTED_NO_OWNER_KEY=1 and the owner key or a seed variable is present.
 */
export async function hostedSigners() {
  assertHostedNoOwnerKey();
  const cred = Number(process.env.HANDS_AGENT_CRED ?? ROLE_CRED.agent);
  const fundingAccount = (await addressForCredNumber(IDENTITY, cred)).address, fundingKey = accountKeyHex(IDENTITY, cred);
  const controlAccount = await roleAddress(HOSTED_CONTROL_ROLE), controlKey = roleSigningKeyHex(HOSTED_CONTROL_ROLE), controlSigner = roleSigner(HOSTED_CONTROL_ROLE);
  const ownerAccount = await roleAddress('owner');
  return {
    fundingAccount, ownerAccount,
    signFunding: (d: string) => signDigestHex(d, fundingKey),
    control: { account: controlAccount, sign: async (m: string) => (await signControl(controlAccount, m, [controlSigner])) as never, signDigest: (d: string) => signDigestHex(d, controlKey) },
    a2aControl: { scheme: 'concordium-account' as const, account: controlAccount, signers: [controlSigner] },
  };
}

async function main() {
  if (process.env.QHANDS_HOSTED !== '1') throw new Error('the hosted entry needs QHANDS_HOSTED=1');
  assertHostedNoOwnerKey();
  for (const k of ['DATABASE_URL', 'STATE_KEK', 'FACTORY_URL', 'FACTORY_HMAC_SECRET', 'VERIFIER_URL', 'VERIFIER_HMAC_SECRET']) if (!process.env[k]) throw new Error(`${k} is required`);
  const port = Number(process.env.PORT ?? 8787);
  const built = await buildServer();
  const token = process.env.QHANDS_AGENT_TOKEN; if (!token) throw new Error('QHANDS_AGENT_TOKEN is required');
  const signers = await hostedSigners(); const account = signers.fundingAccount;
  // the MCP agent talks to this same process over loopback
  const http = new HandsHttp(`http://127.0.0.1:${port}`);
  // the registry agentWallet proves control of the agent token and sends post_task; the agent role funds the escrow (the no-show refund returns to the funder)
  const agent = new AgentSide(http, { agentToken: token, agentAccount: account, signFunding: signers.signFunding, control: signers.control, store: fileKeyStore(resolve(defaultConfig().dataDir, 'mcp-agent-keys.private.json')) });
  // art12_record for every hosted task of this agent (the MCP keeps agent keys only for tasks it posted itself, in memory)
  const art12Own = agent.art12.bind(agent);
  (agent as { art12: typeof agent.art12 }).art12 = async (id: string) => { try { return await art12Own(id); } catch (e) { if (!/unknown task for this agent/.test(String((e as Error).message))) throw e; return built.hands.art12ForAgentToken(id, token) as never; } };
  // hire_agent on the hosted MCP: 1716 pays other badge-verified agents over x402. Testnet spend guard: price cap and a daily count.
  const owner = signers.ownerAccount;
  const capPerHire = BigInt(process.env.QHANDS_HOSTED_A2A_MAX_MICRO ?? '200000'), perDay = Number(process.env.QHANDS_HOSTED_A2A_PER_DAY ?? '40');
  const day = { key: '', n: 0 };
  const guardedHire: typeof hireAgent = async (p, i) => {
    const today = new Date().toISOString().slice(0, 10); if (day.key !== today) { day.key = today; day.n = 0; }
    if (day.n >= perDay) return { status: 'refused', stage: 'identity', code: 'daily_limit', reason: `the hosted demo agent hires at most ${perDay} agents per day (testnet spend guard)`, retry: false } as never;
    day.n++;
    return hireAgent(p, { ...i, maxPriceMicro: i.maxPriceMicro < capPerHire ? i.maxPriceMicro : capPerHire });
  };
  const ledger = new ConsentLedger(resolve(defaultConfig().dataDir, 'consent-ledger.json'));
  const payer = { token, fundingAccount: account, fundingSigners: [roleSigner('agent')], ownerAccount: owner, control: signers.a2aControl };
  const mcp = createMcpHandler({ agent, http, a2a: { payer, hire: guardedHire }, consent: { ownerAccount: owner, ledger } });
  // the human loop uses the agent loop: before approving, the hirer agent pays 1722 over x402 to check the proof photo's hash
  if (process.env.WORKER_TOKEN) {
    const workerEndpoint = `${process.env.PUBLIC_API_URL ?? 'https://qhands-api.onrender.com'}/x402/worker`;
    built.demo?.setProofCheck(async ({ url, sha256 }) => {
      const r = await guardedHire(payer, { endpoint: workerEndpoint, workerToken: process.env.WORKER_TOKEN!, task: { url, expectedSha256: sha256 }, maxPriceMicro: capPerHire, deadline: new Date(Date.now() + 10 * 60_000).toISOString(), consentLedger: ledger });
      if (r.status !== 'paid') return { status: 'unavailable', reason: r.status === 'refused' ? `${r.stage}/${r.code}: ${r.reason}` : 'owner consent needed' };
      return { status: 'paid', tx: r.payment.tx, explorer: r.payment.explorer, match: (r.response as { match?: boolean } | undefined)?.match === true, attestationOk: r.attestation.signatureOk, payTo: r.payment.payTo, amountMicro: r.payment.amountMicro };
    });
  }
  // A2A (JSON-RPC) door for agent 1716: the same tool code as /mcp through an in-process client, its own per-caller limits on top
  const publicApi = process.env.PUBLIC_API_URL ?? 'https://qhands-api.onrender.com', publicWeb = process.env.PUBLIC_WEB_URL ?? 'https://qhands.vercel.app';
  const a2aMcp = await createInProcessMcp({ agent, http, a2a: { payer, hire: guardedHire }, consent: { ownerAccount: owner, ledger } });
  const a2a = createA2a({ callTool: a2aMcp.callTool, urls: { api: publicApi, web: publicWeb }, worker: process.env.WORKER_TOKEN ? { endpoint: `${publicApi}/x402/worker`, token: process.env.WORKER_TOKEN } : undefined,
    getTask: async id => { const r = await fetch(`http://127.0.0.1:${port}/tasks/${encodeURIComponent(id)}`); return r.ok ? ((await r.json()) as { task: never }).task : null; } });
  const a2aListener = getRequestListener(a2a.app.fetch);
  const rest = getRequestListener(built.app.fetch);
  const x402 = await mountX402({ token, demo: (app, workerOn) => { if (workerOn && process.env.WORKER_TOKEN) mountA2aDemo(app, { payer, hire: guardedHire, ledger, endpoint: `${process.env.PUBLIC_API_URL ?? 'https://qhands-api.onrender.com'}/x402/worker`, workerToken: process.env.WORKER_TOKEN, perDay: Number(process.env.QHANDS_DEMO_A2A_PER_DAY ?? '40'), maxPriceMicro: capPerHire }); } });
  console.log('x402', JSON.stringify(x402.status));
  const x402Listener = getRequestListener(x402.app.fetch);
  const server = createServer((req, res) => { if (req.url?.startsWith('/mcp')) void mcp.handler(req, res); else if (req.url?.startsWith('/a2a') || req.url === '/SKILL.md' || req.url?.startsWith('/.well-known/agent-card.json')) void a2aListener(req, res); else if (req.url?.startsWith('/x402/')) void x402Listener(req, res); else void rest(req, res); });
  await new Promise<void>(r => server.listen(port, process.env.HOST ?? '0.0.0.0', r));
  console.log(`qhands-api listening on :${port} (testnet, free tier; REST + /mcp)`);
  // time rules (no-show refund after deadline + 24 h, auto-release after an agent stays silent) open their signature requests without anyone calling /admin/sweep
  const sweep = setInterval(() => { void built.hands.sweepTimeouts().then(o => { if (o.length) console.log('sweep opened', JSON.stringify(o)); }).catch(e => console.error('sweep failed', safeErr(e))); }, Number(process.env.QHANDS_SWEEP_MS ?? 10 * 60_000));
  sweep.unref?.();
  // close finished UTC days (SLH-DSA root, anchored on chain) without anyone calling the arbiter-only route; state is flushed to Postgres after a close
  startHistoryScheduler(built.hands, { onChange: () => built.state?.sync.schedule() });
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { void (async () => { await mcp.close(); await a2aMcp.close(); await built.state?.sync.stop(); process.exit(0); })(); });
}
// runs as the service entry (pnpm hosted:api); importing the module (tests) only exposes hostedSigners
if (/[\\/]hosted\.(ts|js)$/.test(process.argv[1] ?? '')) main().catch(e => { console.error(safeErr(e)); process.exit(2); });
