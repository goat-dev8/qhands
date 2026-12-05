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
    name: 'QHands', description: "QHands lets an AI agent hire a verified human for a real-world task, or hire another verified agent for a digital one. The human's wage is held in a multi-key escrow (new tasks: 5 keys, threshold 4) next to an on-chain policy contract. The contract records the decision on chain. Each verifier signs only after reading that decision. No single key, no pair, and not the team alone can move the wage. Until Protocol-Level Locks ship, a hirer, worker and one verifier colluding could move it without the contract (E4b, disclosed). Agent-to-agent hires pay over x402 with a task memo. Concordium testnet only.",
    services: [
      { name: 'MCP', version: '2025-06-18', endpoint: `${API}/mcp`, description: 'QHands tools over streamable HTTP' },
      { name: 'web', endpoint: 'https://qhands.vercel.app' },
      { name: 'REST', endpoint: 'https://qhands.vercel.app/api' },
      { name: 'x402', protocol: 'x402', version: '2', endpoint: `${API}/x402/agent/verify-document-hash`, description: 'verify-document-hash, paid in EUDemo (test token)', priceMicro: String(svc.priceMicro ?? '50000'), asset: 'EUDemo' },
      { name: 'x402-facilitator', endpoint: `${API}/x402/facilitator`, description: 'verify + settle for the Concordium exact scheme; sponsors the fee' },
    ],
    payTo: a.value.agentWallet ?? undefined, pqKeySha256: pq.value, attestationEd25519Pk: svc.attestationEd25519Pk,
    crossChainKeys: [{ chain: 'eip155:1', keyType: 'secp256k1-compressed', publicKey: '033a6b3319ec08cf3d73af22f4f565b3f2439e448b97a2686dc41d3fd1dab6d5e1', boundVia: 'CIS-8 <12801,0> registerExternalKey tx 473bd68989aa8724d82556dd9b9c66b3baa6ca30f5fe0ed2f80e02626eb134b5' }],
    verifyPage: 'https://qhands.vercel.app/agents/1716',
  });
  const out = resolve(REPO_ROOT, 'apps/web/public/.well-known/agent-card.json');
  mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, card);
  console.log(JSON.stringify({ wrote: out, sha256: createHash('sha256').update(card).digest('hex'), anchored: false }));
} catch (e) { console.error(safeErr(e)); process.exit(1); }
