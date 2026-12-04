/**
 * LIVE (testnet): one full agent -> agent paid call over x402.
 *   payer:  QHands agent token 1716 (TEAM), funding account role `agent`, identity proof signed by the owner account (or the bound EVM key with --evm)
 *   worker: reference worker-agent token 1722 (TEAM, role workerAgentOwner), payTo = role workerAgentPay
 *   our own facilitator (apps/worker-agent/src/facilitator.ts, @x402/concordium exact scheme) verifies with 9 checks and sponsors the fee.
 * Both sides are TEAM-operated: this proves the rails and the mutual check, it is not a third-party run.
 * Flags: --hosted  pay the HOSTED worker-agent 1722 (https://qhands-api.onrender.com/x402/worker, settled by the hosted facilitator)
 *        --evm  sign the identity proof with the EVM key that CIS-8 binds to the owner; --same-agent  loopback with one token (labelled)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, roleAddress, roleSigner, getAccountState, ConsentLedger, safeErr, EXPLORER_TX } from '@qhands/chain';
import { createFacilitator, createFacilitatorApp, createWorkerAgentApp, hireAgent, listen, loadHybridKeys } from '../apps/worker-agent/src/index.js';
import { writeEvidence, liveTx } from './lib/a2a-evidence.js';

const flag = (n: string) => process.argv.includes(n);
try {
  const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
  const payerToken: string = dep.agentToken, workerToken: string = flag('--same-agent') ? dep.agentToken : dep.workerAgentToken;
  const [owner, agentAcct, payTo] = [await roleAddress('owner'), await roleAddress('agent'), await roleAddress('workerAgentPay')];
  const before = { payer: await getAccountState(agentAcct), payTo: await getAccountState(payTo) };
  if (!before.payTo.allowListed) throw new Error('payTo account is not on the EUDemo allow-list');
  const hosted = flag('--hosted');
  const HOSTED = 'https://qhands-api.onrender.com/x402';
  const fac = hosted ? { sponsorAddress: (await (await fetch(`${HOSTED}/status`)).json() as any).sponsor as string } : await createFacilitator();
  const facSrv = hosted ? { url: `${HOSTED}/facilitator`, close: async () => {} } : await listen(createFacilitatorApp(fac as Awaited<ReturnType<typeof createFacilitator>>));
  const wSrv = hosted ? { url: `${HOSTED}/worker`, close: async () => {} } : await listen(await createWorkerAgentApp({ token: workerToken, payTo, priceMicro: '100000', facilitator: facSrv.url, keys: loadHybridKeys(resolve(REPO_ROOT, 'data/gowe/worker-agent-keys.private.json')), allowSameAgent: flag('--same-agent') }));
  // a public document the worker can fetch: the evidence of our own registration gist is pinned by hash (raw gist revision)
  const gist = JSON.parse(readFileSync(resolve(REPO_ROOT, 'evidence/worker-agent-gist.json'), 'utf8'));
  const evm = flag('--evm') ? JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/gowe/agent-evm.private.json'), 'utf8')) : null;
  const res = await hireAgent({
    token: payerToken, fundingAccount: agentAcct, fundingSigners: [roleSigner('agent')], ownerAccount: owner,
    control: evm ? { scheme: 'evm-secp256k1', publicKeyCompressedHex: evm.publicKeyCompressedHex, secretKeyHex: evm.secretKeyHex } : { scheme: 'concordium-account', account: owner, signers: [roleSigner('owner')] },
  }, { endpoint: wSrv.url, workerToken, task: { url: gist.rawUrl, expectedSha256: gist.localSha256 }, maxPriceMicro: 200000n, deadline: new Date(Date.now() + 600_000).toISOString(), consentLedger: new ConsentLedger(), allowSameAgent: flag('--same-agent') });
  const after = { payer: await getAccountState(agentAcct), payTo: await getAccountState(payTo) };
  const txs = res.status === 'paid' ? [liveTx('x402 settlement: EUDemo transfer payer -> worker payTo (sponsored by the facilitator)', res.payment.tx, res.payment.readback.ok, { note: 'fee paid by the sponsor account' })] : [];
  const f = writeEvidence((flag('--evm') ? 'x402-agent-to-agent-evm' : 'x402-agent-to-agent') + (hosted ? '-hosted' : ''), { hosted, workerEndpoint: wSrv.url, facilitator: facSrv.url, label: flag('--same-agent') ? 'LOOPBACK: one agent token on both sides, TEAM-operated' : 'TEAM agents on both sides (token 1716 pays token 1722), not a third-party run', payerToken, workerToken, identityScheme: evm ? 'evm-secp256k1 (CIS-8 bound)' : 'concordium-account', facilitatorSponsor: fac.sponsorAddress, result: res, txs, balancesEUDemoMicro: { payerBefore: String(before.payer.eudemoMicro), payerAfter: String(after.payer.eudemoMicro), payToBefore: String(before.payTo.eudemoMicro), payToAfter: String(after.payTo.eudemoMicro) } });
  console.log(JSON.stringify({ ...(res.status === 'paid' ? { status: res.status, tx: res.payment.tx, explorer: res.payment.explorer, attestation: res.attestation, result: res.response } : res) , evidence: f }, (_k, v) => typeof v === 'bigint' ? String(v) : v, 1));
  await wSrv.close(); await facSrv.close();
  process.exit(res.status === 'paid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
void EXPLORER_TX;
