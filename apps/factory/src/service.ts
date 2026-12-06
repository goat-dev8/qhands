import { z } from 'zod';
import { prepareTaskEscrow, publicKeyOf, type IdentitySecrets, type PreparedEscrow } from '@qhands/chain';
import { FactoryStore, type Reservation } from './store.js';

export const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
export const ReserveBody = z.object({ op: z.literal('reserve'), taskId: z.string().regex(/^[A-Za-z0-9_-]{3,64}$/), nonce: z.string().regex(/^[0-9a-f]{16,64}$/) });
export const PrepareBody = z.object({
  op: z.literal('prepare'), taskId: z.string().regex(/^[A-Za-z0-9_-]{3,64}$/), nonce: z.string().regex(/^[0-9a-f]{16,64}$/), credNumber: z.number().int().nonnegative(),
  publicKeys: z.object({ /** absent in custody v3 (no hirer key; workerB is then required) */ agent: hex64.optional(), worker: hex64, verifierA: hex64, verifierB: hex64, /** custody v2: the worker's second key (5 keys, threshold 4) */ workerB: hex64.optional() }).refine(k => !!k.agent || !!k.workerB, { message: 'a custody v3 escrow (no hirer key) needs both worker keys' }),
});
export const EscrowBody = z.discriminatedUnion('op', [ReserveBody, PrepareBody]);

export interface FactoryChain {
  /** true when an account already exists for this credential number of the identity */
  isTaken(credNumber: number, address: string): Promise<boolean>;
}

/**
 * The factory's only job: derive and prepare credential-deployment payloads of the isolated identity. It never signs a transaction,
 * never broadcasts one, and never sees a private key: the escrow keys (4 in v1, 5 in v2) sign the digest elsewhere and the API submits the deployment.
 */
export class FactoryService {
  constructor(private store: FactoryStore, private secrets: IdentitySecrets, private chain: FactoryChain, private prepare = prepareTaskEscrow) {}

  async addressFor(n: number): Promise<string> {
    // the credential id (hence the address) does not depend on the account keys, so any 4 distinct throwaway public keys give the address
    const k = (i: number) => publicKeyOf((i.toString(16).padStart(2, '0')).repeat(32)); // fixed throwaway secrets: only their (valid) public keys are used
    const p = await this.prepare({ agentPublicKey: k(1), workerPublicKey: k(2), verifierA: { publicKey: k(3) }, verifierB: { publicKey: k(4) }, credNumber: n, secrets: this.secrets, ttlMinutes: 1 });
    return p.address;
  }

  async reserve(taskId: string, now = new Date()): Promise<Reservation> {
    return this.store.reserve(taskId, now.toISOString().slice(0, 10), (n, a) => this.chain.isTaken(n, a), n => this.addressFor(n));
  }

  async prepareEscrow(b: z.infer<typeof PrepareBody>): Promise<PreparedEscrow> {
    await this.store.countPrepare(b.taskId, b.credNumber);
    const p = await this.prepare({ ...(b.publicKeys.agent ? { agentPublicKey: b.publicKeys.agent } : {}), workerPublicKey: b.publicKeys.worker, ...(b.publicKeys.workerB ? { workerPublicKeyB: b.publicKeys.workerB } : {}), verifierA: { publicKey: b.publicKeys.verifierA }, verifierB: { publicKey: b.publicKeys.verifierB }, credNumber: b.credNumber, secrets: this.secrets });
    return p;
  }
}
