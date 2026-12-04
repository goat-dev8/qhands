/**
 * LIVE (testnet): owner consent above a cap, end to end, with the x402 hire from a2a-x402-live.ts.
 *   cap = 0.10 EUDemo (QHANDS_CONSENT_CAP_MICRO), the worker-agent charges 0.15 EUDemo -> above the cap
 *   1. hire_agent with no consent  -> consent_required (the exact question; nothing is paid)
 *   2. the agent OWNER anchors QHC1 + sha256(question) from the owner account (RegisterData, fee sponsored)  <- the live consent anchor
 *   3. hire_agent with consent_tx  -> the anchor is verified on chain (exact question, owner account, fresh) -> paid over x402
 *   4. the same consent tx again   -> refused as replayed (nothing is paid)
 * TEAM agents on both sides.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, roleAddress, roleSigner, ConsentLedger, anchorConsent, safeErr, SponsorBudget } from '@qhands/chain';
import { createFacilitator, createFacilitatorApp, createWorkerAgentApp, hireAgent, listen, loadHybridKeys } from '../apps/worker-agent/src/index.js';
import { writeEvidence, liveTx } from './lib/a2a-evidence.js';

try {
  const dep = JSON.parse(readFileSync(resolve(REPO_ROOT, 'config/deployment.json'), 'utf8'));
  const [owner, agentAcct, payTo] = [await roleAddress('owner'), await roleAddress('agent'), await roleAddress('workerAgentPay')];
  const fac = await createFacilitator({ budget: new SponsorBudget() });
  const facSrv = await listen(createFacilitatorApp(fac));
  const worker = await createWorkerAgentApp({ token: dep.workerAgentToken, payTo, priceMicro: '150000', facilitator: facSrv.url, keys: loadHybridKeys(resolve(REPO_ROOT, 'data/gowe/worker-agent-keys.private.json')) });
  const wSrv = await listen(worker);
  const gist = JSON.parse(readFileSync(resolve(REPO_ROOT, 'evidence/worker-agent-gist.json'), 'utf8'));
  const payer = { token: dep.agentToken, fundingAccount: agentAcct, fundingSigners: [roleSigner('agent')], ownerAccount: owner, control: { scheme: 'concordium-account' as const, account: owner, signers: [roleSigner('owner')] } };
  const ledger = new ConsentLedger();
  const input = { endpoint: wSrv.url, workerToken: dep.workerAgentToken, task: { url: gist.rawUrl, expectedSha256: gist.localSha256 }, maxPriceMicro: 200000n, deadline: new Date(Date.now() + 30 * 60_000).toISOString(), consentLedger: ledger, capMicro: 100000n };
  const step1 = await hireAgent(payer, input);
  if (step1.status !== 'consent_required') throw new Error('expected consent_required, got ' + step1.status);
  console.log('1. consent_required, question hash', step1.questionHash);
  const anchor = await anchorConsent({ question: step1.question, ownerAccount: owner, ownerSigners: [roleSigner('owner')] });
  console.log('2. owner consent anchor', anchor.tx.ok ? 'OK' : 'FAILED', anchor.tx.explorer);
  if (!anchor.tx.ok) throw new Error('anchor failed');
  const step3 = await hireAgent(payer, { ...input, consentTx: anchor.tx.hash });
  console.log('3. hire with consent ->', step3.status, step3.status === 'paid' ? step3.payment.explorer : JSON.stringify(step3));
  const step4 = await hireAgent(payer, { ...input, consentTx: anchor.tx.hash });
  console.log('4. same consent again ->', step4.status, step4.status === 'refused' ? step4.code : '');
  const txs = [liveTx('owner consent anchor QHC1 (RegisterData from the owner account)', anchor.tx.hash, anchor.tx.ok, { sponsorCostMicroCcd: anchor.tx.sponsorCostMicro, costMicroCcd: anchor.tx.senderCostMicro })];
  if (step3.status === 'paid') txs.push(liveTx('x402 settlement above the cap (0.15 EUDemo), after consent', step3.payment.tx, step3.payment.readback.ok));
  const f = writeEvidence('owner-consent', { label: 'TEAM agents on both sides', capMicro: '100000', priceMicro: '150000', question: step1.question, questionHash: step1.questionHash, anchorDataHex: anchor.dataHex, step1: step1.status, step3: step3.status === 'paid' ? { status: 'paid', tx: step3.payment.tx, attestationOk: step3.attestation.signatureOk, result: step3.response } : step3, step4: step4.status === 'refused' ? { status: 'refused', code: step4.code, reason: step4.reason } : step4, txs });
  console.log('evidence', f);
  await wSrv.close(); await facSrv.close();
  process.exit(step3.status === 'paid' && step4.status === 'refused' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
