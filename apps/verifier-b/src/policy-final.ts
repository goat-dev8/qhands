import { viewTaskFinal, viewWorker, viewConfigFinal, readPolicyTx } from '@qhands/chain';
import type { PolicyClient } from '@qhands/verifier';

/**
 * Verifier B's own, READ-ONLY connection to qhands_policy. It holds no policy key and sends nothing:
 *  - view_task and view_config are invoked at the LAST FINALIZED block (never at a block that could still be rolled back);
 *  - the policy verifier account it compares the attest tx against is the one the CONTRACT names in view_config, not an address passed in by anyone;
 *  - the attest tx is read from the chain (a finalized, successful updateContract on the task's own instance).
 */
export function createFinalizedPolicyClient(): PolicyClient {
  return {
    verifierAddress: async () => (await viewConfigFinal()).verifier,
    viewTask: viewTaskFinal,
    viewWorker,
    readTx: readPolicyTx,
    send: async () => { throw new Error('verifier B holds no policy key and sends no transaction'); },
  };
}
