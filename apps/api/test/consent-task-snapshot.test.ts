import { describe, it, expect } from 'vitest';
import { signControl, localKeySigner, publicKeyOf } from '@qhands/chain';
import { generateHybridKeys } from '@qhands/receipt';
import { Hands, TaskBook, DevVerifier } from '../src/index.js';
import { FakeChain, fakeRegistry, fakeVerifier, ADDR } from './fake-chain.js';

const PLACE = { lat: 55.6761, lon: 12.5683, label: 'Cafe Ruby' };
const QUESTION = 'Is the cafe open, and what is the special?';

describe('createTask without consentTx is unchanged', () => {
  /** Deterministic clock, randomness and keys, no policy contract: the stored row, the events and the response are fixed bytes. */
  async function snapshotRun() {
    const t0 = Date.parse('2030-01-01T10:00:00.000Z'); let r = 0;
    const rand = (n: number) => Buffer.alloc(n, (++r) & 0xff);
    const chain = new FakeChain(); const fundingKey = { signingKey: '11'.repeat(32), publicKey: '' };
    fundingKey.publicKey = publicKeyOf(fundingKey.signingKey);
    chain.fundingKeys.set(ADDR.agent, fundingKey.publicKey);
    const book = new TaskBook(':memory:');
    const hands = new Hands({ book, chain, registry: fakeRegistry({ '7002': 'valid' }), workers: new DevVerifier([ADDR.worker]), serviceKeys: generateHybridKeys(), verifier: fakeVerifier(chain).core,
      now: () => new Date(t0), rand, cfg: { arbiterSecret: 'a', challengeSecret: 'fixed-challenge-secret', requireAgentAccountMatchesRegistry: true, custodyV3: true } });
    const ch = hands.issueChallenge('7002', ADDR.agent).challenge;
    const out = await hands.createTask({ control: { account: ADDR.agent, challenge: ch, signature: await signControl(ADDR.agent, ch, [localKeySigner(0, fundingKey.signingKey)]) },
      agentToken: '7002', agentAccount: ADDR.agent, agentPublicKey: '22'.repeat(32), agentKemPublicKey: '33'.repeat(600), question: QUESTION, place: PLACE, radiusM: 300, wageMicro: '1500000', deadline: '2030-01-01T12:00:00.000Z' });
    // custody wording is display text owned elsewhere; everything that createTask stores or returns is compared
    const { custody: _custody, ...task } = out.task as Record<string, unknown>;
    return { response: { ...out, task }, row: book.getTask(out.task.id), events: book.events(out.task.id), actions: book.actionsForTask(out.task.id) };
  }
  it('stored row, events, actions and response match the snapshot taken before owner consent existed', async () => {
    expect(JSON.parse(JSON.stringify(await snapshotRun()))).toMatchSnapshot();
  });
});
