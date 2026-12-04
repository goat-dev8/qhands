import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ROLE_CRED, IDENTITY, signDigestHex, seedKeySigner, addressForCredNumber, accountKeyHex } from '@qhands/chain';
import { AgentSide, HandsHttp } from '@qhands/api';
import { createMcpServer } from './server.js';

/**
 * stdio entry. Environment: HANDS_API_URL, HANDS_AGENT_TOKEN (registry token id), HANDS_AGENT_CRED (dev: seed-derived funding account index).
 * Never prints anything to stdout except MCP frames.
 */
const url = process.env.HANDS_API_URL ?? 'http://127.0.0.1:8787';
const token = process.env.HANDS_AGENT_TOKEN;
if (!token) { console.error('HANDS_AGENT_TOKEN is required'); process.exit(2); }
const cred = Number(process.env.HANDS_AGENT_CRED ?? ROLE_CRED.agent);
// npx users supply the account and a testnet funding key; developers on the gowe machine fall back to the seed-derived role account
const envKey = process.env.QHANDS_AGENT_FUNDING_KEY, envAccount = process.env.QHANDS_AGENT_ACCOUNT;
const account = envAccount ?? (await addressForCredNumber(IDENTITY, cred)).address;
const signingKey = envKey ?? accountKeyHex(IDENTITY, cred);
void seedKeySigner;
const http = new HandsHttp(url);
const agent = new AgentSide(http, { agentToken: token, agentAccount: account, signFunding: d => signDigestHex(d, signingKey) });
// Optional: agent-to-agent hiring over x402 (hire_agent) and owner consent above a cap. Developer machines only: they need the owner and funding keys derived from the gowe seed.
let extra: Partial<Parameters<typeof createMcpServer>[0]> = {};
if (process.env.HANDS_ENABLE_A2A === '1') {
  const { roleAddress, roleSigner, ConsentLedger, REPO_ROOT } = await import('@qhands/chain');
  const { resolve } = await import('node:path');
  const owner = await roleAddress('owner');
  extra = {
    a2a: { payer: { token, fundingAccount: account, fundingSigners: [roleSigner('agent')], ownerAccount: owner, control: { scheme: 'concordium-account', account: owner, signers: [roleSigner('owner')] } } },
    consent: { ownerAccount: owner, ledger: new ConsentLedger(resolve(REPO_ROOT, 'data/gowe/consent-ledger.json')) },
  };
}
const { server } = createMcpServer({ agent, http, ...extra });
await server.connect(new StdioServerTransport());
