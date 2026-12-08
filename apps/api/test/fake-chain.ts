import { createHash, randomBytes } from 'node:crypto';
import { newEdKey, transferDigest, verifyKeySig, ChainError, verifyControlWithKeys } from '@qhands/chain';
import { VerifierCore, KeyStore, type ChainView, type PolicyClient } from '@qhands/verifier';
import type { ChainPort, RegistryPort, TransferSummary } from '../src/ports.js';
import type { BadgeReport } from '@qhands/chain';

export const ADDR = {
  sponsor: '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE',
  agent: '46FcpKjf1LFJb3NSiGVZLiPGbic1U9Pztp1bBs2UfcdfJiMCXZ',
  worker: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3',
  escrows: ['4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv'],
};

/** In-memory chain that enforces what the node enforces: signatures must verify against the account's keys and meet the threshold. */
export class FakeChain implements ChainPort {
  txs: { hash: string; kind: string; sender?: string; transfers: { from: string; to: string; amountMicro: string; tokenId: string }[]; keyIndexes: number[] }[] = [];
  accounts = new Map<string, { threshold: number; keys: Record<number, string> }>();
  anchored = new Map<string, string>();
  listed = new Set<string>();
  counter = 0; nonce = 0; allocCount = 0;
  txCount = () => this.txs.length;
  private escrowAddrs = [...ADDR.escrows];

  async escrowAddressFor(n: number) { return this.escrowAddrs[n % this.escrowAddrs.length]; }
  async anchorRaw(dataHex: string) { const hash = this.hash('anchor'); this.anchored.set(hash, dataHex); this.txs.push({ hash, kind: 'anchor', transfers: [], keyIndexes: [] }); return { tx: { hash, explorer: '', status: 'finalized', type: 'registerData', ok: true, rejectReason: null, senderCostMicro: '0', sponsorCostMicro: '5500000', ms: 1 }, dataHex }; }
  async allocateCredNumber() { return 100 + ++this.allocCount; }
  newKey() { return newEdKey(); }
  /** keys that may sign control messages for an account (defaults to the funding key) */
  controlKeys = new Map<string, string>();
  async verifyControl(account: string, message: string, signature: any) {
    const k = this.controlKeys.get(account) ?? this.fundingKeys.get(account);
    if (!k) return { ok: false, reason: 'unknown account' };
    return (await verifyControlWithKeys(account, message, signature, { 0: k }, 1)) ? { ok: true } : { ok: false, reason: 'bad signature' };
  }
  /** EUDemo balances the verifier sees. Unset means "plenty". */
  balances = new Map<string, bigint>();
  async prepareEscrow(o: Parameters<ChainPort['prepareEscrow']>[0]) {
    const address = await this.escrowAddressFor(o.credNumber);
    const expirySec = Math.floor(Date.now() / 1000) + 1800;
    const digestHex = createHash('sha256').update([o.agentPublicKey ?? '', o.workerPublicKey, o.verifierA.publicKey, o.verifierB.publicKey, o.workerPublicKeyB ?? '', o.credNumber, expirySec].join('|')).digest('hex');
    return { identity: 1, credNumber: o.credNumber, address, credId: 'fake', publicKeys: { ...(o.agentPublicKey ? { agent: o.agentPublicKey } : {}), worker: o.workerPublicKey, verifierA: o.verifierA.publicKey, verifierB: o.verifierB.publicKey, ...(o.workerPublicKeyB ? { workerB: o.workerPublicKeyB } : {}) }, digestHex, payloadJson: 'fake', expirySec };
  }
  async submitEscrow(prep: any, sigs: Record<string, string>) {
    const v3 = !prep.publicKeys.agent, v2 = !!prep.publicKeys.workerB && !v3;
    for (const r of [...(v3 ? [] : ['agent']), 'worker', 'verifierA', 'verifierB', ...(v2 || v3 ? ['workerB'] : [])]) if (!verifyKeySig(prep.digestHex, sigs[r], prep.publicKeys[r])) throw new ChainError(new Error('Verification failed'), 'node_rejected');
    this.accounts.set(prep.address, v3 ? { threshold: 4, keys: { 0: prep.publicKeys.worker, 1: prep.publicKeys.workerB, 2: prep.publicKeys.verifierA, 3: prep.publicKeys.verifierB } } : { threshold: v2 ? 4 : 3, keys: { 0: prep.publicKeys.agent, 1: prep.publicKeys.worker, 2: prep.publicKeys.verifierA, 3: prep.publicKeys.verifierB, ...(v2 ? { 4: prep.publicKeys.workerB } : {}) } });
    this.escrowNonce.set(prep.address, 1);
    const hash = this.hash('deploy');
    this.txs.push({ hash, kind: 'deploy', transfers: [], keyIndexes: [] });
    return { address: prep.address, credId: 'fake', credNumber: prep.credNumber, identity: 1, txHash: hash, ms: 1 };
  }
  async ensureAllowListed(a: string) { const already = this.listed.has(a); this.listed.add(a); return { alreadyListed: already }; }
  async isAllowListed(a: string) { return this.listed.has(a); }
  /** next nonce of each escrow (the node refuses a duplicate nonce; that is what kills a pre-signed refund after a release) */
  escrowNonce = new Map<string, number>();
  async sponsorAddress() { return ADDR.sponsor; }
  async prepareTransfer(o: any) {
    const en = this.escrowNonce.get(o.sender);
    return { sender: o.sender, recipient: o.recipient, micro: String(o.micro), nonce: String(en ?? ++this.nonce), expirySec: Math.floor(Date.now() / 1000) + 1800, numSignatures: o.numSignatures, ...(o.memo ? { memo: o.memo } : {}), sponsor: ADDR.sponsor };
  }
  transferDigest(p: any) { return transferDigest(p); }
  async submitTransfer(p: any, signers: any[], _ctx: any) {
    const digest = await transferDigest(p);
    const acct = this.accounts.get(p.sender);
    const valid = new Set<number>();
    for (const s of signers) {
      const sig = await s.sign(Buffer.from(digest, 'hex'));
      const pub = acct ? acct.keys[s.keyIndex] : this.fundingKeys.get(p.sender);
      if (pub && verifyKeySig(digest, sig, pub)) valid.add(s.keyIndex);
    }
    const need = acct ? acct.threshold : 1;
    if (valid.size < need) throw new ChainError(Object.assign(new Error('Verification failed'), { code: 'INVALID_ARGUMENT' }));
    if (!this.listed.has(p.recipient)) throw new Error('recipient not allow-listed');
    const en = this.escrowNonce.get(p.sender);
    if (en !== undefined) { if (String(p.nonce) !== String(en)) throw new ChainError(Object.assign(new Error(Number(p.nonce) < en ? 'Duplicate nonce' : 'Nonce too large'), { code: 'INVALID_ARGUMENT' })); this.escrowNonce.set(p.sender, en + 1); }
    const hash = this.hash('transfer');
    this.txs.push({ hash, kind: 'transfer', sender: p.sender, transfers: [{ from: p.sender, to: p.recipient, amountMicro: p.micro, tokenId: 'EUDemo', memo: p.memo } as any], keyIndexes: [...valid].sort() });
    return { hash, explorer: '', status: 'finalized', type: 'tokenUpdate', ok: true, rejectReason: null, senderCostMicro: '0', sponsorCostMicro: '7803349', ms: 1 };
  }
  fundingKeys = new Map<string, string>();
  async anchor(sha: string) {
    const dataHex = '484e4431' + sha; const hash = this.hash('anchor'); this.anchored.set(hash, dataHex);
    this.txs.push({ hash, kind: 'anchor', transfers: [], keyIndexes: [] });
    return { tx: { hash, explorer: '', status: 'finalized', type: 'registerData', ok: true, rejectReason: null, senderCostMicro: '0', sponsorCostMicro: '5500000', ms: 1 }, dataHex };
  }
  async readAnchor(tx: string, expected: string) { const d = this.anchored.get(tx); return d ? { found: true, dataHex: d, matches: d === expected, blockHash: 'b'.repeat(63) + (this.counter % 10) } : { found: false, matches: false }; }
  async readTransfer(tx: string): Promise<TransferSummary> { const t = this.txs.find(x => x.hash === tx); return { ok: !!t, transfers: t?.transfers ?? [], type: 'tokenUpdate', rejectReason: null }; }
  async readSignerSet(tx: string) { const t = this.txs.find(x => x.hash === tx); return t ? { blockHash: 'b', senderKeyIndexes: t.keyIndexes, sponsorKeyIndexes: [0] } : null; }
  async readEscrowStructure(a: string) {
    const acct = this.accounts.get(a);
    if (acct) return { accountThreshold: 1, credentialThreshold: acct.threshold, keyIndexes: Object.keys(acct.keys).map(Number), keys: acct.keys, ccdMicro: '0' };
    const k = this.fundingKeys.get(a) ?? this.controlKeys.get(a); if (!k) throw new Error('no such account');
    return { accountThreshold: 1, credentialThreshold: 1, keyIndexes: [0], keys: { 0: k }, ccdMicro: '0' };
  }
  private hash(kind: string) { return createHash('sha256').update(kind + ++this.counter + randomBytes(4).toString('hex')).digest('hex'); }
}

export function fakeRegistry(state: Record<string, 'valid' | 'invalid' | 'unknown'>, owner = ADDR.agent): RegistryPort {
  return {
    async checkBadge(token: string): Promise<BadgeReport> {
      const s = state[token] ?? 'invalid';
      const agent = s === 'invalid' && !(token in state) ? null : { tokenId: token, ownerAccount: owner, status: 'Active', agentUri: 'https://x', agentWallet: owner, metadataHashHex: 'a'.repeat(64), registeredAt: '2026-11-24T03:00:29.593+00:00', revokedAt: null };
      return { state: s, token, reason: s === 'valid' ? 'ok' : s === 'unknown' ? 'registry read failed (fake)' : 'not valid (fake)', agent: s === 'unknown' ? null : agent,
        checks: { registered: !!agent, active: true, cardServed: true, hashMatchesChain: s === 'valid', badgeBlockNamesToken: true, ownerMatches: true }, cardSha256: 'a'.repeat(64), card: { name: 'Fake agent' }, pqKeyHash: null };
    },
  };
}

export function fakeChainView(chain: FakeChain): ChainView {
  return {
    readEscrowStructure: a => chain.readEscrowStructure(a),
    eudemoBalanceMicro: async a => chain.balances.get(a) ?? 10n ** 12n,
    transferDigest: p => transferDigest(p),
    readTransfer: async h => { const r = await chain.readTransfer(h); return { ok: r.ok, transfers: r.transfers }; },
    verifyEscrowPayload: (prep, exp) => ((!exp.verifierA || prep.publicKeys.verifierA === exp.verifierA) && (!exp.verifierB || prep.publicKeys.verifierB === exp.verifierB) ? { ok: true } : { ok: false, reason: 'verifier keys differ' }),
  };
}
export function fakeVerifier(chain: FakeChain, o: { now?: () => Date; requirePolicyAttest?: boolean; policy?: PolicyClient } = {}) {
  const store = new KeyStore(Buffer.alloc(32, 7));
  return { core: new VerifierCore(store, fakeChainView(chain), { now: o.now, requirePolicyAttest: o.requirePolicyAttest ?? !!o.policy, policy: o.policy }), store };
}
