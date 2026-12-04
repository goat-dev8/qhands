import { describe, it, expect } from 'vitest';
import { newEdKey, signDigestHex, signControl, localKeySigner } from '@qhands/chain';
import { generateHybridKeys, generateHistoryKeys } from '@qhands/receipt';
import { Hands, TaskBook, createApp, HandsHttp, AgentSide, DevVerifier, HandsError } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';
import { FakePolicy } from './fake-policy.js';

const fakeVerifyEscrow = (() => ({ ok: true })) as never;
const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };
function rig() {
  const chain = new FakeChain(); const fundingKey = newEdKey(); const workerAcct = newEdKey(); const workerKey = newEdKey();
  chain.fundingKeys.set(ADDR.agent, fundingKey.publicKey); chain.listed.add(ADDR.agent); chain.fundingKeys.set(ADDR.worker, workerAcct.publicKey);
  const policy = new FakePolicy(chain, () => Date.now());
  const vf = fakeVerifier(chain, { now: () => new Date(), policy });
  const hands = new Hands({ book: new TaskBook(':memory:'), chain, policy, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), historyKeys: generateHistoryKeys(), verifier: vf.core, now: () => new Date(), cfg: { arbiterSecret: 'x' } });
  const http = new HandsHttp(createApp(hands));
  const agent = new AgentSide(http, { agentToken: '7002', agentAccount: ADDR.agent, signFunding: d => signDigestHex(d, fundingKey.signingKey), control: { account: ADDR.agent, sign: (m: string) => signControl(ADDR.agent, m, [localKeySigner(0, fundingKey.signingKey)]) as never, signDigest: d => signDigestHex(d, fundingKey.signingKey) } }, fakeVerifyEscrow);
  return { chain, policy, hands, agent, workerKey };
}
async function posted(r: ReturnType<typeof rig>) {
  const { task } = await r.agent.hire({ question: 'Is the cafe open?', place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: new Date(Date.now() + 2 * 3600_000).toISOString() });
  await r.agent.advance(task.id); return task.id as string;
}

describe('wallet path: the worker signs its own contract calls in the Concordium Browser Wallet (sponsored)', () => {
  it('pending offers the sponsor-signed call; the wallet-sent accept is checked on chain and recorded', async () => {
    const r = rig(); const id = await posted(r);
    const acc: any = await r.hands.accept(id, { workerAccount: ADDR.worker, workerPublicKey: r.workerKey.publicKey, workerPublicKeyB: newEdKey().publicKey });
    const pend: any[] = await r.hands.pending(id, 'worker', acc.workerKey);
    const pa = pend.find(p => p.kind === 'policy_accept'); expect(pa.walletTx).toBeTruthy();
    expect(pend.find(p => p.kind === 'escrow_deploy').walletTx).toBeUndefined();
    const tx = r.policy.walletSend(pa.walletTx);
    const res: any = await r.hands.walletSent(id, acc.workerKey, { actionId: pa.actionId, txHash: tx.hash });
    expect(res.tx.ok).toBe(true);
    expect((await r.agent.status(id)).policy.txs.accept.hash).toBe(tx.hash);
  });
  it('refuses a transaction from another sender or on another contract, and needs the worker secret', async () => {
    const r = rig(); const id = await posted(r);
    const acc: any = await r.hands.accept(id, { workerAccount: ADDR.worker, workerPublicKey: r.workerKey.publicKey, workerPublicKeyB: newEdKey().publicKey });
    const pa = (await r.hands.pending(id, 'worker', acc.workerKey) as any[]).find(p => p.kind === 'policy_accept');
    const other = r.policy.walletSend(pa.walletTx, { sender: ADDR.agent });
    await expect(r.hands.walletSent(id, acc.workerKey, { actionId: pa.actionId, txHash: other.hash })).rejects.toMatchObject({ code: 'wallet_tx_mismatch' });
    await expect(r.hands.walletSent(id, 'wrong-secret', { actionId: pa.actionId, txHash: other.hash })).rejects.toBeInstanceOf(HandsError);
    r.policy.contractOverride = '<13232,0>';
    const elsewhere = r.policy.walletSend(pa.walletTx);
    await expect(r.hands.walletSent(id, acc.workerKey, { actionId: pa.actionId, txHash: elsewhere.hash })).rejects.toMatchObject({ code: 'wallet_tx_mismatch' });
  });
});
