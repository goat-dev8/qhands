import { describe, it, expect } from 'vitest';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ConsentLedger, canonicalQuestion, consentAnchorHex, consentRequired, questionHashHex, verifyConsent, consentCapMicro, type ConsentQuestion, type ConsentAnchorRead } from '../src/consent.js';
import { evmAddress, evmPersonalSign, evmRecover, evmVerify, newEvmKey, cis8CanonicalMessage, registerExternalKeyParam, setExternalReferenceParam, externalKeyId } from '../src/cis8.js';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const Q: ConsentQuestion = { v: 1, kind: 'hire_agent', agentToken: '1716', task: 'verify-document-hash https://example.org/a.pdf abcd', wageMicro: '2500000', worker: 'agent:1722:PAY', deadline: '2026-12-05T10:00:00.000Z' };
const anchor = (q: ConsentQuestion, sender = OWNER, blockTimeMs = Date.now()): ConsentAnchorRead => ({ found: true, dataHex: consentAnchorHex(questionHashHex(q)), sender, blockTimeMs });
const TX = 'ab'.repeat(32);

describe('consent cap boundary', () => {
  it('exactly at the cap the agent acts alone; one micro above needs consent', () => {
    expect(consentRequired(1_000_000n, 1_000_000n)).toBe(false);
    expect(consentRequired(999_999n, 1_000_000n)).toBe(false);
    expect(consentRequired(1_000_001n, 1_000_000n)).toBe(true);
    expect(consentRequired('5', 4n)).toBe(true);
  });
  it('the cap is configurable and defaults to 1 EUDemo', () => {
    expect(consentCapMicro({})).toBe(1_000_000n);
    expect(consentCapMicro({ QHANDS_CONSENT_CAP_MICRO: '250000' } as never)).toBe(250_000n);
    expect(consentCapMicro({ QHANDS_CONSENT_CAP_MICRO: 'abc' } as never)).toBe(1_000_000n);
  });
});

describe('consent anchor (QHC1)', () => {
  it('the anchor data is QHC1 + sha256 of the canonical question; key order does not matter', () => {
    const shuffled = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(Q).reverse()))) as ConsentQuestion;
    expect(canonicalQuestion(shuffled)).toBe(canonicalQuestion(Q));
    expect(consentAnchorHex(questionHashHex(Q))).toBe(Buffer.from('QHC1').toString('hex') + questionHashHex(Q));
    expect(consentAnchorHex(questionHashHex(Q)).length).toBe(8 + 64);
  });
  it('accepts the owner anchor of exactly this question, once', async () => {
    const ledger = new ConsentLedger();
    const v = await verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger, read: async () => anchor(Q) });
    expect(v.ok).toBe(true);
  });
  it('a replayed anchor is refused', async () => {
    const ledger = new ConsentLedger(); const read = async () => anchor(Q);
    expect((await verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger, read })).ok).toBe(true);
    const again = await verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger, read });
    expect(again.ok).toBe(false); expect(again.ok === false && again.code).toBe('replayed');
  });
  it('a wrong question hash is refused (any field changed)', async () => {
    for (const changed of [{ wageMicro: '2500001' }, { task: 'other task' }, { worker: 'agent:1722:OTHER' }, { deadline: '2026-12-05T10:00:01.000Z' }, { agentToken: '1717' }]) {
      const approved = anchor({ ...Q, ...changed });
      const v = await verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger: new ConsentLedger(), read: async () => approved });
      expect(v.ok === false && v.code, JSON.stringify(changed)).toBe('wrong_question');
    }
  });
  it('an anchor sent from another account is refused', async () => {
    const v = await verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger: new ConsentLedger(), read: async () => anchor(Q, '4pppXVxaT5MKZbMMMrr8gM3aNQBBnXpVRhirL3paxoftqyFiJv') });
    expect(v.ok === false && v.code).toBe('wrong_signer');
  });
  it('an unknown tx, a non-QHC1 anchor, a stale anchor and a failed read are refused with distinct codes', async () => {
    const mk = (read: () => Promise<ConsentAnchorRead>) => verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger: new ConsentLedger(), read });
    expect((await mk(async () => ({ found: false }))) as any).toMatchObject({ code: 'not_found' });
    expect((await mk(async () => ({ found: true, dataHex: Buffer.from('HND1' + 'a'.repeat(32)).toString('hex'), sender: OWNER, blockTimeMs: Date.now() }))) as any).toMatchObject({ code: 'wrong_question' });
    expect((await mk(async () => anchor(Q, OWNER, Date.now() - 2 * 3600_000))) as any).toMatchObject({ code: 'expired' });
    expect((await mk(async () => { throw new Error('node down'); })) as any).toMatchObject({ code: 'unreadable' });
    expect((await verifyConsent({ txHash: 'zz', question: Q, ownerAccount: OWNER, ledger: new ConsentLedger() })) as any).toMatchObject({ code: 'not_found' });
  });
  it('a failed check does not consume the anchor', async () => {
    const ledger = new ConsentLedger();
    await verifyConsent({ txHash: TX, question: Q, ownerAccount: OWNER, ledger, read: async () => anchor({ ...Q, task: 'x' }) });
    expect(ledger.has(TX)).toBe(false);
  });
});

describe('CIS-8 external key (EVM)', () => {
  it('derives the well-known Ethereum address of private key 1', () => {
    const sk = new Uint8Array(32); sk[31] = 1;
    expect(evmAddress(secp256k1.getPublicKey(sk, true))).toBe('0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');
  });
  it('personal_sign round-trips: recovers the signer key and rejects other keys and messages', () => {
    const k = newEvmKey(); const m = Buffer.from('hello agent');
    const sig = evmPersonalSign(m, k.secretKeyHex);
    expect(sig.length).toBe(65); expect([27, 28]).toContain(sig[64]);
    expect(evmRecover(m, sig)).toBe(k.publicKeyCompressedHex);
    expect(evmVerify(m, sig.toString('hex'), k.publicKeyCompressedHex)).toBe(true);
    expect(evmVerify(Buffer.from('hello agent!'), sig.toString('hex'), k.publicKeyCompressedHex)).toBe(false);
    expect(evmVerify(m, sig.toString('hex'), newEvmKey().publicKeyCompressedHex)).toBe(false);
    expect(evmRecover(m, Buffer.alloc(65))).toBeNull();
  });
  it('the canonical message follows the CIS-8 layout byte for byte', () => {
    const k = newEvmKey(); const g = '42'.repeat(32);
    const m = cis8CanonicalMessage({ account: OWNER, genesisHashHex: g, publicKeyCompressedHex: k.publicKeyCompressedHex });
    expect(m.subarray(0, 18).toString('ascii')).toBe('CIS-8/v1/canonical');
    expect(m.readBigUInt64LE(18 + 32)).toBe(12801n); expect(m.readBigUInt64LE(18 + 32 + 8)).toBe(0n);
    expect(m.subarray(18 + 48, 18 + 80).toString('hex')).toBe(g);
    const tail = m.subarray(18 + 80);
    expect(tail.readUInt32LE(0)).toBe('eip155:1'.length);
    expect(tail.subarray(4, 12).toString()).toBe('eip155:1');
    expect(tail.subarray(12).equals(Buffer.concat([externalKeyId(k.publicKeyCompressedHex), Buffer.from([22, 0, 0, 0]), Buffer.from('ethereum-personal-sign')]))).toBe(true);
  });
  it('parameters: register carries key, scheme, signature and zero metadata; setExternalReference carries token, Some, contract, kind 0', () => {
    const k = newEvmKey(); const sig = Buffer.alloc(65, 7);
    const p = registerExternalKeyParam({ publicKeyCompressedHex: k.publicKeyCompressedHex, signature: sig });
    expect(p.subarray(0, externalKeyId(k.publicKeyCompressedHex).length).equals(externalKeyId(k.publicKeyCompressedHex))).toBe(true);
    expect(p.subarray(p.length - 4).readUInt32LE()).toBe(0);
    const e = setExternalReferenceParam('1716', k.publicKeyCompressedHex);
    expect(e[0]).toBe(8); expect(e.readBigUInt64LE(1)).toBe(1716n); expect(e[9]).toBe(1);
    expect(e.readBigUInt64LE(10)).toBe(12801n); expect(e[26]).toBe(0);
  });
});
