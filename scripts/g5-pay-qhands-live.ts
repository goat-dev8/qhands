/**
 * LIVE (testnet), G5: QHands' own agent 1716 GETS PAID. Agent 1722 (TEAM) hires 1716's x402 service at
 * https://qhands-api.onrender.com/x402/agent (payTo = 1716's payment wallet), with a QHX1 task memo; the hosted facilitator settles.
 * Both sides are TEAM-operated: this proves the rails and the mutual checks, not a third-party run.
 */
import { roleAddress, roleSigner, getAccountState, ConsentLedger, safeErr } from '@qhands/chain';
import { hireAgent } from '../apps/worker-agent/src/index.js';
import { writeEvidence, liveTx } from './lib/a2a-evidence.js';

try {
  const ENDPOINT = 'https://qhands-api.onrender.com/x402/agent';
  const [owner, funding] = [await roleAddress('workerAgentOwner'), await roleAddress('workerAgentPay')];
  const desc: any = await (await fetch(`${ENDPOINT}/.well-known/qhands-agent.json`)).json();
  const before = { payer: await getAccountState(funding), payTo: await getAccountState(desc.payTo) };
  const cardUrl = 'https://qhands.vercel.app/agents/1722/agent-card-v2.json';
  const sha = (await import('node:crypto')).createHash('sha256').update(Buffer.from(await (await fetch(cardUrl)).arrayBuffer())).digest('hex');
  const res = await hireAgent({ token: '1722', fundingAccount: funding, fundingSigners: [roleSigner('workerAgentPay')], ownerAccount: owner, control: { scheme: 'concordium-account', account: owner, signers: [roleSigner('workerAgentOwner')] } },
    { endpoint: ENDPOINT, workerToken: '1716', task: { url: cardUrl, expectedSha256: sha }, maxPriceMicro: 100000n, deadline: new Date(Date.now() + 600_000).toISOString(), consentLedger: new ConsentLedger() });
  const after = { payer: await getAccountState(funding), payTo: await getAccountState(desc.payTo) };
  const txs = res.status === 'paid' ? [liveTx('x402 settlement: EUDemo 1722 funding -> 1716 payment wallet (sponsored by the facilitator)', res.payment.tx, res.payment.readback.ok, { note: 'fee paid by the sponsor account' })] : [];
  const f = writeEvidence('x402-qhands-gets-paid', { label: 'G5: QHands agent 1716 is paid by TEAM agent 1722 (not a third-party run)', payerToken: '1722', workerToken: '1716', endpoint: ENDPOINT, result: res, txs,
    balancesEUDemoMicro: { payerBefore: String(before.payer.eudemoMicro), payerAfter: String(after.payer.eudemoMicro), payToBefore: String(before.payTo.eudemoMicro), payToAfter: String(after.payTo.eudemoMicro) } });
  console.log(JSON.stringify(res.status === 'paid' ? { status: 'paid', tx: res.payment.tx, readback: res.payment.readback, attestation: res.attestation, memo: (res.response as any)?.paymentMemo, evidence: f } : { ...res, evidence: f }, (_k, v) => typeof v === 'bigint' ? String(v) : v, 1));
  process.exit(res.status === 'paid' ? 0 : 1);
} catch (e) { console.error(safeErr(e)); process.exit(1); }
