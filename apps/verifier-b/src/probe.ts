import { getClient } from '@qhands/chain';

/** `/health?probe=chain`: proves this host reaches a Concordium testnet node (last finalized block height). No key is involved. */
export async function chainProbe(): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  try {
    const s = await getClient().getConsensusStatus();
    return { reachable: true, lastFinalizedHeight: String(s.lastFinalizedBlockHeight), transport: process.env.QHANDS_GRPC_WEB_URL ? 'grpc-web relay' : 'grpc (node client, TLS)', ms: Date.now() - t0 };
  } catch (e) { return { reachable: false, error: String((e as Error).message ?? e).slice(0, 160), ms: Date.now() - t0 }; }
}
