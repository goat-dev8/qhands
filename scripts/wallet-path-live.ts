/**
 * LIVE (testnet): proves the hosted wallet path with a TEAM DEMO worker. It plays the Concordium Browser Wallet exactly as the extension does
 * for sendSponsoredTransaction (signableFromJSON -> signAndFinalize with the account key -> sendTransaction), then reports the hash
 * to /tasks/:id/wallet-sent. Labelled TEAM DEMO: the worker account is a team account, not a stranger.
 */
import * as sdk from '@concordium/web-sdk';
import { getClient, roleAddress, roleSigner, accountSignerFrom, newEdKey, signDigestHex, safeErr, verifyPresignedRefund } from '@qhands/chain';
import { writeFileSync } from 'node:fs';
const API = 'https://qhands.vercel.app/api';
const j = async (path: string, init: any = {}): Promise<any> => { const r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }, body: init.body ? JSON.stringify(init.body) : undefined }); const t: any = await r.json(); if (r.status >= 300) throw new Error(`${path} ${r.status} ${JSON.stringify(t).slice(0, 300)}`); return t; };
try {
  const worker = await roleAddress('demoWorker1'); const key = newEdKey(); const keyB = newEdKey(); // custody v2: the worker's second escrow key (index 4)
  const posted = await j('/demo/task', { method: 'POST', body: { lat: 30.0444, lon: 31.2357 } });
  const id = posted.taskId; console.log('task', id);
  for (let i = 0; i < 30; i++) { const t = (await j(`/tasks/${id}`)).task; if (t.policy?.taskId) break; await new Promise(r => setTimeout(r, 3000)); }
  const acc = await j(`/tasks/${id}/accept`, { method: 'POST', body: { workerAccount: worker, workerPublicKey: key.publicKey, workerPublicKeyB: keyB.publicKey } });
  const H = { 'x-worker-key': acc.workerKey };
  const pend = (await j(`/tasks/${id}/pending?role=worker`, { headers: H })).pending;
  const pa = pend.find((p: any) => p.kind === 'policy_accept'); if (!pa?.walletTx) throw new Error('no walletTx offered');
  // the wallet's steps
  const signable = sdk.Transaction.fromJSONString(pa.walletTx, sdk.Transaction.signableFromJSON as never);
  const final = await sdk.Transaction.signAndFinalize(signable as any, accountSignerFrom([roleSigner('demoWorker1')]));
  const hash = (await getClient().sendTransaction(final as any)).toString();
  const sent = await j(`/tasks/${id}/wallet-sent`, { method: 'POST', headers: H, body: { actionId: pa.actionId, txHash: hash } });
  // the escrow-deploy co-signature with the worker's escrow key (the browser key in the web app)
  const pend2 = (await j(`/tasks/${id}/pending?role=worker`, { headers: H })).pending;
  const dep = pend2.find((p: any) => p.kind === 'escrow_deploy');
  if (dep) await j(`/tasks/${id}/signatures`, { method: 'POST', headers: H, body: { role: 'worker', actionId: dep.actionId, signature: await signDigestHex(dep.digest, key.signingKey), ...(dep.signatureB ? { signatureB: await signDigestHex(dep.digest, keyB.signingKey) } : {}) } });
  // custody v2: pre-sign the fixed no-show refund (whole wage back to the hirer, escrow nonce 1) after checking it
  const pre = pend2.find((p: any) => p.kind === 'refund_presign');
  if (pre) {
    const tk = (await j(`/tasks/${id}`)).task;
    const v = await verifyPresignedRefund(pre.params, pre.digest, { escrow: tk.escrowAccount, agentAccount: tk.agentAccount, micro: tk.wageMicro, taskId: id });
    if (!v.ok) throw new Error('refusing to pre-sign the refund: ' + v.reason);
    await j(`/tasks/${id}/signatures`, { method: 'POST', headers: H, body: { role: 'worker', actionId: pre.actionId, signature: await signDigestHex(pre.digest, key.signingKey) } });
  }
  const t = (await j(`/tasks/${id}`)).task;
  const ev = { network: 'concordium-testnet', kind: 'wallet-path-accept', label: 'TEAM DEMO worker; the box plays the wallet (same calls as sendSponsoredTransaction)', taskId: id, policy: t.policy, acceptTx: hash, walletSent: sent.tx, status: t.status, at: new Date().toISOString() };
  const f = `evidence/wallet-path-accept-${ev.at.replace(/[:.]/g, '-')}.json`; writeFileSync(f, JSON.stringify(ev, null, 1));
  console.log(JSON.stringify({ id, acceptTx: hash, sent: sent.tx, status: t.status, contract: t.policy?.contract, evidence: f }));
} catch (e) { console.error(safeErr(e)); process.exit(1); }
