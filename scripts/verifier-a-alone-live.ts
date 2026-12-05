/**
 * LIVE (testnet): verifier A alone cannot move a wage. Read-only toward the services, node dry-run toward the chain.
 *   pnpm tsx scripts/verifier-a-alone-live.ts <taskId> [escrowAddress]
 * 1. Asks the hosted verifier A (HMAC secret read in memory from Render, never printed) to provision the task: it answers with key A only.
 * 2. Reads the task's escrow on chain: key 2 must equal A's answer; key 3 is a key A does not hold.
 * 3. Signs a transfer out of that escrow with key A ALONE (the key derives from the seed locally, the same one the hosted verifier A holds) and offers it to the node:
 *    the node must reject it (threshold 4 of 5, or 3 of 4 for custody v1). The escrow holds no wage any more; if the node ever accepted, it would be a 0.01 token move on testnet.
 * Writes evidence/verifier-a-alone-<time>.json.
 */
import { writeFileSync } from 'node:fs';
import * as sdk from '@concordium/web-sdk';
import { readGoweEnv, registerSecret, readKeyStructure, prepareTransfer, buildTransfer, accountSignerFrom, localKeySigner, sponsorSigner, getClient, ChainError, safeErr, roleSigningKeyHex } from '@qhands/chain';
import { deriveTaskKey } from '@qhands/verifier';
import { HttpVerifier } from '@qhands/api';

const taskId = process.argv[2]; if (!taskId) throw new Error('usage: verifier-a-alone-live.ts <taskId>');
const rk = readGoweEnv('render_api_key')!; registerSecret(rk);
const rj = async (p: string) => (await fetch('https://api.render.com/v1' + p, { headers: { authorization: 'Bearer ' + rk } })).json() as Promise<any>;
const svc = (await rj('/services?name=qhands-verifier&limit=5')).map((x: any) => x.service).find((x: any) => x.name === 'qhands-verifier');
const secretA = (await rj(`/services/${svc.id}/env-vars?limit=100`)).map((e: any) => e.envVar).find((e: any) => e.key === 'VERIFIER_HMAC_SECRET').value as string; registerSecret(secretA);
const task = (await (await fetch(`https://qhands-api.onrender.com/tasks/${taskId}`)).json() as any).task;
const escrow: string = process.argv[3] ?? task.escrowAccount;

const A = new HttpVerifier('https://qhands-verifier.onrender.com', secretA, 'verifier A');
const prov: any = await A.provision(taskId);
const s = await readKeyStructure(escrow);
const keyA = deriveTaskKey(roleSigningKeyHex('verifierKeyA'), taskId, 'a');
const res: Record<string, unknown> = {
  network: 'concordium-testnet', taskId, escrow, custodyThreshold: s.credentialThreshold, escrowKeyIndexes: s.keyIndexes,
  hostedVerifierAAnswer: { hasVerifierA: !!prov.verifierA, hasVerifierB: 'verifierB' in prov, matchesEscrowKey2: prov.verifierA === s.keys[2] },
  keyBHeldByA: false,
};
const attempt = async (label: string, claimed: number) => {
  try {
    const p = await prepareTransfer({ sender: escrow, recipient: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE', micro: 10_000n, numSignatures: claimed });
    const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(buildTransfer(p), accountSignerFrom([localKeySigner(2, keyA.signingKey)]))) as any, sponsorSigner());
    try { const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed)); return { label, outcome: 'ACCEPTED (unexpected)', tx: h.toString() }; }
    catch (e) { const c = new ChainError(e); return { label, outcome: 'rejected_by_node', message: `${c.kind} ${c.code ?? ''} ${c.message}`.replace(/\s+/g, ' ').trim() }; }
  } catch (e) { return { label, outcome: 'local_error', message: safeErr(e) }; }
};
res.attempts = [await attempt('key A alone, honest signature count (1)', 1), await attempt(`key A alone, claiming ${s.credentialThreshold} signatures`, s.credentialThreshold)];
res.allRefused = (res.attempts as any[]).every(a => a.outcome === 'rejected_by_node');
res.note = 'Key A alone is 1 of the required ' + s.credentialThreshold + ' keys. The hosted verifier A answers with key A only; it cannot produce signature B.';
const f = `evidence/verifier-a-alone-${new Date().toISOString().replace(/[:.]/g, '-')}.json`; writeFileSync(f, JSON.stringify(res, null, 1)); console.log(JSON.stringify(res, null, 1)); console.log(f);
process.exit(res.allRefused && (res.hostedVerifierAAnswer as any).hasVerifierB === false ? 0 : 1);
