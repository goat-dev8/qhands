/**
 * Rich agent cards (ERC-8004 registration-v1 shape + the official "Verified by Concordium badge" A2A extension v1).
 * The extension block mirrors GET https://agent-registry-mcp.concordium.com/v1/get-badge-JSON/<badge> (contracts.cis8 and verification included),
 * so the hosted check-badge reports no issues. Stable key order, LF only, one trailing newline: the bytes are what gets hashed on chain.
 */
import { REGISTRY_CAIP, tokenAddress } from '@qhands/chain';

export const PQ_KEY_METADATA = 'qhands.pq_key_sha256';
const NET = REGISTRY_CAIP.split(':')[1];
const CHAIN = `ccd:${NET}`;

export interface CardService { name: string; endpoint: string; version?: string; protocol?: string; description?: string; priceMicro?: string; asset?: string; agentCard?: string }
export interface RichCardInput {
  token: string; ownerAccount: string; agentWallet: string; name: string; description: string; image?: string;
  services: CardService[]; payTo?: string; pqKeySha256: string; attestationEd25519Pk?: string;
  crossChainKeys?: { chain: string; keyType: string; publicKey: string; boundVia: string }[];
  verifyPage?: string;
}

export function badgeExtension(token: string, ownerAccount: string, agentWallet: string) {
  const badge = tokenAddress(token);
  return {
    uri: 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1',
    description: 'Verified by Concordium badge — on-chain agent identity in a CIS-8004 registry',
    required: false,
    params: {
      tokenAddress: `${CHAIN}/cis-2:${badge}`,
      owner: { account: `${CHAIN}:${ownerAccount}` },
      agentWallet: `${CHAIN}:${agentWallet}`,
      contracts: { cis8004: REGISTRY_CAIP, cis8: `${CHAIN}:12801.0` },
      verify: 'Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status=Active + card SHA-256 == metadata_hash.',
      verification: { service: 'Concordium Agent Registry', verifyUrl: `https://agent-registry-mcp.concordium.com/v1/badge-check/${badge}`, mcp: 'https://agent-registry-mcp.concordium.com/mcp', docs: 'https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/concordium-badge.html' },
    },
  };
}

export function buildRichCard(o: RichCardInput): string {
  const card: Record<string, unknown> = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: o.name,
    description: o.description,
    ...(o.image ? { image: o.image } : {}),
    services: o.services,
    x402Support: Boolean(o.payTo),
    active: true,
    registrations: [{ agentId: Number(o.token), agentRegistry: REGISTRY_CAIP }],
    supportedTrust: ['concordium-id-backed'],
    capabilities: { extensions: [badgeExtension(o.token, o.ownerAccount, o.agentWallet)] },
    pq: { scheme: 'ML-DSA-65', publicKeySha256: o.pqKeySha256, metadataKey: PQ_KEY_METADATA, hybridWith: 'Ed25519', ...(o.attestationEd25519Pk ? { ed25519PublicKey: o.attestationEd25519Pk } : {}) },
    ...(o.payTo ? { payment: { protocol: 'x402', scheme: 'exact', network: CHAIN, asset: 'EUDemo', payTo: o.payTo, memo: 'QHX1:<sha256 of the task intent>' } } : {}),
    ...(o.crossChainKeys?.length ? { crossChainKeys: o.crossChainKeys } : {}),
    verification: { badgeCheck: `https://agent-registry-mcp.concordium.com/v1/check-badge/${tokenAddress(o.token)}?network=testnet`, ...(o.verifyPage ? { page: o.verifyPage } : {}) },
    network: 'concordium-testnet',
  };
  return JSON.stringify(card, null, 2) + '\n';
}
