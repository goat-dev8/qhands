import { policyVerifierActor, preparePolicyCall, submitPolicyCall, viewTask, viewWorker, readPolicyTx, viewConfig } from '@qhands/chain';
import type { PolicyClient } from './core.js';

/** The deployed qhands_policy (address from config/deployment.json): this process holds the verifier-role account key (gowe seed, role policyVerifier unless overridden) and pays its own fees. */
export function createRealPolicyClient(): PolicyClient {
  let actor: Awaited<ReturnType<typeof policyVerifierActor>> | undefined;
  const me = async () => (actor ??= await policyVerifierActor());
  return {
    verifierAddress: async () => (await me()).address,
    viewTask, viewWorker, readTx: readPolicyTx,
    send: async (method, paramHex) => {
      const a = await me();
      const cfg = await viewConfig();
      if (cfg.verifier !== a.address) throw new Error('this verifier account does not hold the verifier role of qhands_policy');
      const p = await preparePolicyCall({ sender: a.address, method, param: Buffer.from(paramHex, 'hex'), sponsored: false });
      return submitPolicyCall(p, [a.signer]);
    },
  };
}
