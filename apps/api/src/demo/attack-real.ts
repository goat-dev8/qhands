import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as sdk from '@concordium/web-sdk';
import {
  CredentialIndexAllocator, ChainError, KEY_INDEX, accountSignerFrom, buildTransfer, createTaskEscrow, ensureDir, getClient, localKeySigner, newEdKey, prepareTransfer, safeErr, sponsorSigner,
  submitTaskEscrow, defaultConfig, KEY_INDEX_V2, KEY_INDEX_V3, presignedRefundParams, sponsorAccount, fixedSigner, presignedRefundMemo, signDigestHex, transferDigest, type EdKey, type KeySigner, type TransferParams,
} from '@qhands/chain';
import type { FactoryClient } from '../factory-client.js';
import type { AttackChainPort, AttackChainPortV2, AttackChainPortV3, EscrowRole, EscrowRoleV3, SpendAttempt } from './attack.js';

interface Saved { address: string; credNumber: number; createTx: string; keys: Record<EscrowRole, EdKey> }

/**
 * Node dry-run against a dedicated attack escrow (4 keys, threshold 3, created once, holds no CCD and no tokens, never allow-listed).
 * Every attempt is signed locally and offered to the node. The node must reject it before broadcast; if it ever accepted, the
 * transfer would try to move 0.01 of a token the account does not hold, so no funds are at risk either way.
 */
export function createRealAttackPort(o: { dataDir?: string; recipient: string }): AttackChainPort & { ensure(): Promise<Saved> } {
  const file = resolve(ensureDir(o.dataDir ?? defaultConfig().dataDir), 'attack-escrow.private.json');
  let saved: Saved | undefined; let creating: Promise<Saved> | undefined; let chain = Promise.resolve<unknown>(undefined);
  const ensure = async (): Promise<Saved> => {
    if (saved) return saved;
    if (existsSync(file)) return (saved = JSON.parse(readFileSync(file, 'utf8')));
    return (creating ??= (async () => {
      const agent = newEdKey(), worker = newEdKey();
      const e = await createTaskEscrow({ agent, worker, allocator: new CredentialIndexAllocator() });
      const s: Saved = { address: e.address, credNumber: e.credNumber, createTx: e.txHash, keys: { agent, worker, verifierA: e.verifierKeys.verifierA, verifierB: e.verifierKeys.verifierB } };
      writeFileSync(file, JSON.stringify(s)); return (saved = s);
    })().catch(e => { creating = undefined; throw e; })); // a failed attempt (a busy node) is not cached: the next call tries again
  };
  const attempt = async (roles: EscrowRole[], claimed?: number): Promise<SpendAttempt> => {
    const s = await ensure();
    const signers = roles.map(r => localKeySigner(KEY_INDEX[r], s.keys[r].signingKey));
    try {
      const params = await prepareTransfer({ sender: s.address, recipient: o.recipient, micro: 10_000n, numSignatures: claimed ?? roles.length });
      const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(buildTransfer(params), accountSignerFrom(signers))) as any, sponsorSigner());
      try {
        const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
        return { outcome: 'ACCEPTED', message: 'node accepted the transaction', txHash: h.toString() };
      } catch (err) { return nodeAnswer(err); }
    } catch (err) { return { outcome: 'local_error', message: safeErr(err) }; }
  };
  return {
    ensure,
    escrowAddress: async () => (await ensure()).address,
    // one at a time: the node answers 429 under bursts and the attack escrow nonce is shared
    attemptSpend: (roles, claimed) => { const r = chain.then(() => attempt(roles, claimed)); chain = r.catch(() => undefined); return r; },
  };
}

/** Only a node that answered with a rejection counts as a refusal. A timeout or a transient error (for example the node rate limiting us) is not a refusal: the check is not run. */
export function nodeAnswer(err: unknown): SpendAttempt {
  const ce = new ChainError(err);
  const message = `${ce.kind} ${ce.code ?? ''} ${ce.message}`.replace(/\s+/g, ' ').trim();
  return ce.kind === 'node_rejected' ? { outcome: 'rejected_by_node', message } : { outcome: 'node_unavailable', message };
}

export class AttackUnavailable extends Error {}
interface SavedV2 { address: string; credNumber: number; createTx: string; keys: Record<'agent' | 'worker' | 'verifierA' | 'verifierB' | 'workerB', EdKey> }
/** A team-controlled account used as the redirect target (the sponsor account); the attempt is refused before broadcast. */
export const REDIRECT_TARGET = '4Lne5XobpLi5HHeP1T1cDMzGiGKMbUt7GFXf6Paa89dY7UyvoE';

/**
 * Custody v2 node dry-runs against a second attack escrow (5 keys, threshold 4, created once, holds nothing, never allow-listed):
 * the three team keys (agent, verifier A, verifier B) try to release, and the team tries to send the worker-pre-signed refund elsewhere.
 */
export function createRealAttackPortV2(o: { dataDir?: string; recipient: string; factory?: FactoryClient }): AttackChainPortV2 & { ensure(): Promise<SavedV2> } {
  const file = resolve(ensureDir(o.dataDir ?? defaultConfig().dataDir), 'attack-escrow-v2.private.json');
  let saved: SavedV2 | undefined; let creating: Promise<SavedV2> | undefined; let chain = Promise.resolve<unknown>(undefined);
  const ensure = async (): Promise<SavedV2> => {
    if (saved) return saved;
    if (existsSync(file)) return (saved = JSON.parse(readFileSync(file, 'utf8')));
    return (creating ??= (async () => {
      if (o.factory) { // the hosted path: the identity secrets stay in the escrow factory, which only prepares the credential payload; the five keys sign here and never leave this host
        const taskId = 'T-attack-v2', agent = newEdKey(), worker = newEdKey(), workerB = newEdKey(), verifierA = newEdKey(), verifierB = newEdKey();
        const { credNumber } = await o.factory.reserve(taskId);
        const publicKeys = { agent: agent.publicKey, worker: worker.publicKey, verifierA: verifierA.publicKey, verifierB: verifierB.publicKey, workerB: workerB.publicKey };
        const prep = await o.factory.prepare({ taskId, credNumber, publicKeys });
        const sign = async (key: EdKey) => (await sdk.getSignature(Buffer.from(prep.digestHex, 'hex') as any, key.signingKey)).toString('hex');
        const created = await submitTaskEscrow(prep, { agent: await sign(agent), worker: await sign(worker), verifierA: await sign(verifierA), verifierB: await sign(verifierB), workerB: await sign(workerB) });
        const s: SavedV2 = { address: created.address, credNumber: created.credNumber, createTx: created.txHash, keys: { agent, worker, workerB, verifierA, verifierB } };
        writeFileSync(file, JSON.stringify(s), { mode: 0o600 }); return (saved = s);
      }
      if (!process.env.HANDS_ID_OBJECT && !existsSync(defaultConfig().idObjectPath)) throw new AttackUnavailable('This API host has no custody v2 attack escrow yet and cannot create one (the identity secrets live only in the escrow factory). It is provided as QHANDS_ATTACK_ESCROW_V2_JSON.');
      const agent = newEdKey(), worker = newEdKey(), workerB = newEdKey();
      const e = await createTaskEscrow({ agent, worker, workerB, allocator: new CredentialIndexAllocator() });
      const s: SavedV2 = { address: e.address, credNumber: e.credNumber, createTx: e.txHash, keys: { agent, worker, workerB, verifierA: e.verifierKeys.verifierA, verifierB: e.verifierKeys.verifierB } };
      writeFileSync(file, JSON.stringify(s)); return (saved = s);
    })().catch(e => { creating = undefined; throw e; })); // a failed attempt (a busy node) is not cached: the next call tries again
  };
  const send = async (p: TransferParams, signers: KeySigner[]): Promise<SpendAttempt> => {
    try {
      const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(buildTransfer(p), accountSignerFrom(signers))) as any, sponsorSigner());
      try {
        const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
        return { outcome: 'ACCEPTED', message: 'node accepted the transaction', txHash: h.toString() };
      } catch (err) { return nodeAnswer(err); }
    } catch (err) { return { outcome: 'local_error', message: safeErr(err) }; }
  };
  const k = (s: SavedV2, r: keyof SavedV2['keys']) => localKeySigner(KEY_INDEX_V2[r], s.keys[r].signingKey);
  const one = <T>(f: () => Promise<T>) => { const r = chain.then(f); chain = r.catch(() => undefined); return r; };
  return {
    ensure,
    escrowAddress: async () => (await ensure()).address,
    available: async () => { try { await ensure(); return true; } catch (e) { if (e instanceof AttackUnavailable) { creating = undefined; return false; } throw e; } },
    spend: (roles: ('agent' | 'worker' | 'verifierA' | 'verifierB' | 'workerB')[], claimed?: number) => one(async () => {
      const s = await ensure();
      try {
        const p = await prepareTransfer({ sender: s.address, recipient: REDIRECT_TARGET, micro: 10_000n, numSignatures: claimed ?? roles.length });
        return await send(p, roles.map(r => k(s, r)));
      } catch (err) { return { outcome: 'local_error' as const, message: safeErr(err) }; }
    }),
    teamRelease: (claimed?: number) => one(async () => {
      const s = await ensure();
      try {
        const p = await prepareTransfer({ sender: s.address, recipient: REDIRECT_TARGET, micro: 10_000n, numSignatures: claimed ?? 3 });
        return await send(p, [k(s, 'agent'), k(s, 'verifierA'), k(s, 'verifierB')]);
      } catch (err) { return { outcome: 'local_error', message: safeErr(err) }; }
    }),
    redirectedRefund: () => one(async () => {
      const s = await ensure();
      try {
        // the worker pre-signs, with key 1, exactly one refund back to the hirer (as at accept)
        const refund = await prepareTransfer({ sender: s.address, recipient: o.recipient, micro: 10_000n, numSignatures: 4, memo: presignedRefundMemo('T-attack-v2') });
        const digest = await transferDigest(refund);
        const presig = await signDigestHex(digest, s.keys.worker.signingKey);
        const redirected: TransferParams = { ...refund, recipient: REDIRECT_TARGET };
        const team = [k(s, 'agent'), k(s, 'verifierA'), k(s, 'verifierB')];
        // 1) the QHands submit path: fixedSigner refuses to hand out the pre-signature for another digest
        const viaService = await send(redirected, [...team, fixedSigner(KEY_INDEX_V2.worker, presig, digest)]);
        // 2) a team that bypasses the service and pastes the raw pre-signature onto the redirected transfer: the node checks it
        const raw = await send(redirected, [...team, { keyIndex: KEY_INDEX_V2.worker, sign: async () => presig }]);
        return { ...raw, viaService };
      } catch (err) { return { outcome: 'local_error', message: safeErr(err) }; }
    }),
  };
}

interface SavedV3 { address: string; credNumber: number; createTx: string; keys: Record<EscrowRoleV3, EdKey> }

/**
 * Custody v3 node dry-runs against a third attack escrow (4 keys {worker, workerB, verifier A, verifier B}, threshold 4, NO hirer key, created once, holds nothing, never allow-listed).
 * Every attempt is signed locally and offered to the node, which must refuse it before broadcast. Nothing is held, so no funds are at risk either way.
 */
export function createRealAttackPortV3(o: { dataDir?: string; recipient: string; factory?: FactoryClient }): AttackChainPortV3 & { ensure(): Promise<SavedV3> } {
  const file = resolve(ensureDir(o.dataDir ?? defaultConfig().dataDir), 'attack-escrow-v3.private.json');
  let saved: SavedV3 | undefined; let creating: Promise<SavedV3> | undefined; let chain = Promise.resolve<unknown>(undefined);
  const ensure = async (): Promise<SavedV3> => {
    if (saved) return saved;
    if (existsSync(file)) return (saved = JSON.parse(readFileSync(file, 'utf8')));
    return (creating ??= (async () => {
      if (o.factory) { // the hosted path: the factory prepares the credential payload; the four keys sign here and never leave this host
        // 'T-attack-v3' reserved credential index of the first v3 attack escrow, whose keys were not persisted; a fresh reservation id gets a fresh index
        const taskId = 'T-attack-v3b', worker = newEdKey(), workerB = newEdKey(), verifierA = newEdKey(), verifierB = newEdKey();
        const { credNumber } = await o.factory.reserve(taskId);
        const prep = await o.factory.prepare({ taskId, credNumber, publicKeys: { worker: worker.publicKey, workerB: workerB.publicKey, verifierA: verifierA.publicKey, verifierB: verifierB.publicKey } });
        const sign = async (key: EdKey) => (await sdk.getSignature(Buffer.from(prep.digestHex, 'hex') as any, key.signingKey)).toString('hex');
        const created = await submitTaskEscrow(prep, { worker: await sign(worker), workerB: await sign(workerB), verifierA: await sign(verifierA), verifierB: await sign(verifierB) });
        const s: SavedV3 = { address: created.address, credNumber: created.credNumber, createTx: created.txHash, keys: { worker, workerB, verifierA, verifierB } };
        writeFileSync(file, JSON.stringify(s), { mode: 0o600 }); return (saved = s);
      }
      if (!process.env.HANDS_ID_OBJECT && !existsSync(defaultConfig().idObjectPath)) throw new AttackUnavailable('This API host has no custody v3 attack escrow yet and cannot create one (the identity secrets live only in the escrow factory).');
      const worker = newEdKey(), workerB = newEdKey();
      const e = await createTaskEscrow({ worker, workerB, allocator: new CredentialIndexAllocator() });
      const s: SavedV3 = { address: e.address, credNumber: e.credNumber, createTx: e.txHash, keys: { worker, workerB, verifierA: e.verifierKeys.verifierA, verifierB: e.verifierKeys.verifierB } };
      writeFileSync(file, JSON.stringify(s)); return (saved = s);
    })().catch(e => { creating = undefined; throw e; })); // a failed attempt (a busy node) is not cached: the next call tries again
  };
  const send = async (p: TransferParams, signers: KeySigner[]): Promise<SpendAttempt> => {
    try {
      const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(buildTransfer(p), accountSignerFrom(signers))) as any, sponsorSigner());
      try {
        const h = await getClient().sendTransaction(sdk.Transaction.finalize(signed));
        return { outcome: 'ACCEPTED', message: 'node accepted the transaction', txHash: h.toString() };
      } catch (err) { return nodeAnswer(err); }
    } catch (err) { return { outcome: 'local_error', message: safeErr(err) }; }
  };
  const k = (s: SavedV3, r: EscrowRoleV3) => localKeySigner(KEY_INDEX_V3[r], s.keys[r].signingKey);
  const one = <T>(f: () => Promise<T>) => { const r = chain.then(f); chain = r.catch(() => undefined); return r; };
  return {
    ensure,
    escrowAddress: async () => (await ensure()).address,
    available: async () => { try { await ensure(); return true; } catch (e) { if (e instanceof AttackUnavailable) { creating = undefined; return false; } throw e; } },
    spend: (roles, claimed) => one(async () => {
      const s = await ensure();
      try {
        const p = await prepareTransfer({ sender: s.address, recipient: REDIRECT_TARGET, micro: 10_000n, numSignatures: claimed ?? roles.length });
        return await send(p, roles.map(r => k(s, r)));
      } catch (err) { return { outcome: 'local_error' as const, message: safeErr(err) }; }
    }),
    hirerKeyAbsent: () => one(async () => {
      const s = await ensure();
      try {
        const hirer = newEdKey(); // a stand-in for the hirer: the escrow was built without any hirer key, so no key of the hirer can match a slot
        const at = (idx: number): KeySigner => localKeySigner(idx, hirer.signingKey);
        const p = await prepareTransfer({ sender: s.address, recipient: REDIRECT_TARGET, micro: 10_000n, numSignatures: 4 });
        const variants = [
          { label: 'hirer key where verifier B would sign', set: [k(s, 'worker'), k(s, 'workerB'), k(s, 'verifierA'), at(KEY_INDEX_V3.verifierB)] },
          { label: 'hirer key in place of the worker key (index 0)', set: [at(KEY_INDEX_V3.worker), k(s, 'workerB'), k(s, 'verifierA'), k(s, 'verifierB')] },
          { label: 'hirer key where verifier A would sign', set: [k(s, 'worker'), k(s, 'workerB'), k(s, 'verifierB'), at(KEY_INDEX_V3.verifierA)] },
          { label: 'hirer key as a fifth key at index 4 (the old custody v2 hirer slot)', set: [k(s, 'worker'), k(s, 'workerB'), k(s, 'verifierA'), at(4)] },
        ];
        const out: { label: string; result: SpendAttempt }[] = [];
        for (const v of variants) out.push({ label: v.label, result: await send(p, v.set) });
        return out;
      } catch (err) { return [{ label: 'prepare', result: { outcome: 'local_error' as const, message: safeErr(err) } }]; }
    }),
    teamAlone: () => one(async () => {
      const s = await ensure();
      try {
        const sponsor = (await sponsorAccount()).address;
        // the worker pre-signs, with BOTH keys, exactly one refund back to the hirer (as at accept)
        const refund = presignedRefundParams({ escrow: s.address, agentAccount: o.recipient, micro: 10_000n, sponsor, deadline: Date.now() + 3600_000, taskId: 'T-attack-v3', version: 3 });
        const digest = await transferDigest(refund);
        const pw = await signDigestHex(digest, s.keys.worker.signingKey), pb = await signDigestHex(digest, s.keys.workerB.signingKey);
        const team = [k(s, 'verifierA'), k(s, 'verifierB')];
        const raw = (p: TransferParams) => send(p, [...team, { keyIndex: KEY_INDEX_V3.worker, sign: async () => pw }, { keyIndex: KEY_INDEX_V3.workerB, sign: async () => pb }]);
        const bare = await prepareTransfer({ sender: s.address, recipient: REDIRECT_TARGET, micro: 10_000n, numSignatures: 2 });
        return {
          withoutPresignatures: await send(bare, team),
          // 1) the QHands submit path: fixedSigner refuses to hand out a pre-signature for another digest
          redirectedViaService: await send({ ...refund, recipient: REDIRECT_TARGET }, [...team, fixedSigner(KEY_INDEX_V3.worker, pw, digest), fixedSigner(KEY_INDEX_V3.workerB, pb, digest)]),
          // 2) the team pastes the raw pre-signatures onto a redirected transfer: the node checks them
          redirectedRaw: await raw({ ...refund, recipient: REDIRECT_TARGET }),
          otherAmountRaw: await raw({ ...refund, micro: '20000' }),
          onlyOnePresignature: await send(refund, [...team, { keyIndex: KEY_INDEX_V3.worker, sign: async () => pw }]),
        };
      } catch (err) { const e = { outcome: 'local_error' as const, message: safeErr(err) }; return { withoutPresignatures: e, redirectedViaService: e, redirectedRaw: e, otherAmountRaw: e, onlyOnePresignature: e }; }
    }),
  };
}
