/**
 * G7: the rich card for QHands agent token 1716, served at https://qhands.vercel.app/.well-known/agent-card.json.
 * PREPARED ONLY: it is not anchored on chain until the owner approves an owner-key setAgentURI (then: hash the SERVED bytes,
 * setAgentURI(agent_uri, metadata_hash) in one tx, re-check the badge). Until then token 1716 keeps its current gist card.
 *   pnpm tsx scripts/build-agent-card-1716.ts      (reads public chain state only, writes the card, sends nothing)
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { REPO_ROOT, readAgent, readMetadataValue, safeErr } from '@qhands/chain';
import { buildRichCard, PQ_KEY_METADATA } from './lib/agent-card.js';

const API = 'https://qhands-api.onrender.com';
try {
  const a = await readAgent('1716'); if (!a.ok || !a.value) throw new Error('cannot read token 1716');
  const pq = await readMetadataValue('1716', PQ_KEY_METADATA); if (!pq.ok || !pq.value) throw new Error('no pq key hash on chain');
  const svc: any = await (await fetch(`${API}/x402/agent/.well-known/qhands-agent.json`)).json();
  const card = buildRichCard({
    token: '1716', ownerAccount: a.value.ownerAccount, agentWallet: a.value.agentWallet ?? a.value.ownerAccount,
    name: 'QHands', description: "QHands lets an AI agent hire a verified human for a real-world task, or hire another verified agent for a digital one. The human's wage stays in a native escrow account next to an on-chain policy contract. The contract records the decision on chain. It never holds the wage. New tasks (custody v3) use four keys with threshold four and no hirer key: the worker's two keys and two separate verifier services must all sign, and each verifier signs only after reading the contract's decision. A no-show refund is the one transfer the worker pre-signs at accept; a sweeper completes it. A hirer, worker and one verifier colluding cannot move the wage on these escrows; the worker and both verifiers colluding still could until Protocol-Level Locks ship. Older v1 and v2 tasks keep that E4b limit (disclosed). Agent-to-agent hires pay over x402 with a task memo, and A2A clients reach the same skills. Concordium testnet only.",
    services: [
      { name: 'MCP', version: '2025-06-18', endpoint: `${API}/mcp`, description: 'QHands tools over streamable HTTP' },
      { name: 'web', endpoint: 'https://qhands.vercel.app' },
      { name: 'REST', endpoint: 'https://qhands.vercel.app/api' },
      { name: 'x402', protocol: 'x402', version: '2', endpoint: `${API}/x402/agent/verify-document-hash`, description: 'verify-document-hash, paid in EUDemo (test token)', priceMicro: String(svc.priceMicro ?? '50000'), asset: 'EUDemo' },
      { name: 'A2A', protocol: 'a2a', version: '0.3.0', endpoint: `${API}/a2a`, agentCard: `${API}/.well-known/agent-card.json`, description: 'JSON-RPC message/send and tasks/get: hire_human, hire_agent, task_status, approve, reject' },
      { name: 'verdict', endpoint: `${API}/verdict`, description: 'free PAY / HOLD / BLOCK check before you hire or pay: ?agent=<token or account> or ?task=<id>; fails closed' },
      { name: 'verify', endpoint: 'https://www.npmjs.com/package/qhands-verify', description: 'npx qhands-verify task <id> --chain: re-checks receipts, seals and anchors against the node without trusting QHands' },
      { name: 'x402-facilitator', endpoint: `${API}/x402/facilitator`, description: 'verify + settle for the Concordium exact scheme; sponsors the fee' },
    ],
    payTo: a.value.agentWallet ?? undefined, pqKeySha256: pq.value, attestationEd25519Pk: svc.attestationEd25519Pk,
    crossChainKeys: [{ chain: 'eip155:1', keyType: 'secp256k1-compressed', publicKey: '033a6b3319ec08cf3d73af22f4f565b3f2439e448b97a2686dc41d3fd1dab6d5e1', boundVia: 'CIS-8 <12801,0> registerExternalKey tx 473bd68989aa8724d82556dd9b9c66b3baa6ca30f5fe0ed2f80e02626eb134b5' }],
    verifyPage: 'https://qhands.vercel.app/agents/1716',
  });
  const out = resolve(REPO_ROOT, 'apps/web/public/.well-known/agent-card.json');
  mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, card);
  writeFileSync(resolve(REPO_ROOT, 'apps/web/public/agents/1716/agent-card-v4.json'), card);
  console.log(JSON.stringify({ wrote: out, sha256: createHash('sha256').update(card).digest('hex'), anchored: false }));
} catch (e) { console.error(safeErr(e)); process.exit(1); }
