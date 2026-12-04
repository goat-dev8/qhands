import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as sdk from '@concordium/web-sdk';
import {
  CredentialIndexAllocator, ChainError, KEY_INDEX, accountSignerFrom, buildTransfer, createTaskEscrow, ensureDir, getClient, localKeySigner, newEdKey, prepareTransfer, safeErr, sponsorSigner,
  defaultConfig, type EdKey,
} from '@qhands/chain';
import type { AttackChainPort, EscrowRole, SpendAttempt } from './attack.js';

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
    })());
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
      } catch (err) {
        const ce = new ChainError(err);
        return { outcome: 'rejected_by_node', message: `${ce.kind} ${ce.code ?? ''} ${ce.message}`.replace(/\s+/g, ' ').trim() };
      }
    } catch (err) { return { outcome: 'local_error', message: safeErr(err) }; }
  };
  return {
    ensure,
    escrowAddress: async () => (await ensure()).address,
    // one at a time: the node answers 429 under bursts and the attack escrow nonce is shared
    attemptSpend: (roles, claimed) => { const r = chain.then(() => attempt(roles, claimed)); chain = r.catch(() => undefined); return r; },
  };
}
