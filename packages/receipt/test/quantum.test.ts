import { describe, it, expect } from 'vitest';
import { generateHybridKeys, makeQSeal, verifyQSeal, verifyQSealPqOnly, sealId, dataHashOf, signHire, verifyHire,
  merkleRoot, inclusionProof, verifyInclusion, generateHistoryKeys, buildDay, verifyDay, verifyDayRootSig, recordHash, anchorMemo, ANCHOR_PREFIX, type QSeal, type DayBundle } from '../src/index.js';

const keys = generateHybridKeys();
const hk = generateHistoryKeys();
const mk = (i: number, day = '2026-12-04', kind: any = 'post'): QSeal => makeQSeal({ kind, taskId: 'T-' + i, at: `${day}T10:00:${String(i % 60).padStart(2, '0')}.000Z`, actor: 'acct', dataHash: dataHashOf({ i }), refs: { tx: 'ab'.repeat(32) } }, keys);

describe('Q1 hire signature', () => {
  const body = { question: 'q', wage: '1.00', agentToken: '7' };
  it('verifies both halves and binds the body and token', () => {
    const s = signHire(body, '7', keys);
    expect(verifyHire(s, body, '7').ok).toBe(true);
    expect(verifyHire(s, { ...body, wage: '9.00' }, '7')).toMatchObject({ ok: false });
    expect(verifyHire(s, body, '8')).toMatchObject({ ok: false });
    expect(verifyHire(s, { ...body, hybrid: s }, '7').ok).toBe(true); // the signature field itself is excluded from the hash
  });
  it('rejects when either half is broken', () => {
    const s = signHire(body, '7', keys);
    const a = structuredClone(s); a.ed25519.sig = '00'.repeat(64);
    const b = structuredClone(s); b.mldsa65.sig = b.mldsa65.sig.slice(0, -2) + (b.mldsa65.sig.endsWith('00') ? '01' : '00');
    expect(verifyHire(a, body, '7')).toMatchObject({ ok: false, ed25519: false, mldsa65: true });
    expect(verifyHire(b, body, '7')).toMatchObject({ ok: false, mldsa65: false });
  });
  it('a hire signature is not a valid Q-Seal (domain separation)', () => {
    expect(verifyQSeal(signHire(body, '7', keys) as any).ok).toBe(false);
  });
});

describe('Q2 Q-Seal', () => {
  it('verifies, and ML-DSA-only verification does not need Ed25519', () => {
    const s = mk(1); expect(verifyQSeal(s).ok).toBe(true);
    const noEd = structuredClone(s); noEd.ed25519.sig = '00'.repeat(64);
    expect(verifyQSeal(noEd).ok).toBe(false); expect(verifyQSealPqOnly(noEd)).toBe(true);
  });
  it('tampering with the event breaks it; the pinned key is enforced', () => {
    const s = mk(2); const t = structuredClone(s); t.receipt.actor = 'evil';
    expect(verifyQSeal(t).ok).toBe(false); expect(verifyQSealPqOnly(t)).toBe(false);
    expect(verifyQSealPqOnly(s, '00'.repeat(32))).toBe(false);
  });
});

describe('Q3 Merkle', () => {
  const ids = Array.from({ length: 11 }, (_, i) => sealId(mk(i)));
  it('inclusion proofs verify for every leaf and every size', () => {
    for (let n = 1; n <= 11; n++) { const sub = ids.slice(0, n), root = merkleRoot(sub); for (let i = 0; i < n; i++) expect(verifyInclusion(sub[i]!, inclusionProof(sub, i), root)).toBe(true); }
  });
  it('wrong leaf, wrong index and wrong root fail', () => {
    const root = merkleRoot(ids), p = inclusionProof(ids, 3);
    expect(verifyInclusion(ids[4]!, p, root)).toBe(false);
    expect(verifyInclusion(ids[3]!, { ...p, index: 2 }, root)).toBe(false);
    expect(verifyInclusion(ids[3]!, p, merkleRoot(ids.slice(0, 10)))).toBe(false);
  });
});

describe('Q3 day root (SLH-DSA)', () => {
  const day1 = Array.from({ length: 6 }, (_, i) => mk(i, '2026-12-04'));
  const d1 = buildDay('2026-12-04', day1, hk, null);
  const anchor1 = { txHash: 'cd'.repeat(32), blockHash: 'ef'.repeat(32) };
  const day2 = Array.from({ length: 4 }, (_, i) => mk(i + 10, '2026-12-05'));
  const d2 = buildDay('2026-12-05', day2, hk, { signed: d1.signed, anchor: anchor1 });
  const bundle1: DayBundle = { signed: d1.signed, seals: day1 };
  const bundle2: DayBundle = { signed: d2.signed, seals: day2, previous: d1.signed };

  it('a well-formed day verifies (day 1 and the chained day 2)', () => { expect(verifyDay(bundle1).ok).toBe(true); expect(verifyDay(bundle2).ok).toBe(true); });
  it('day 2 names the previous record hash and the anchoring block', () => {
    expect(d2.signed.record.prevRecordHash).toBe(recordHash(d1.signed)); expect(d2.signed.record.prevAnchor).toEqual(anchor1);
  });
  it('anchor payload is QH1R + record hash (36 bytes)', () => {
    const m = anchorMemo(d1.signed); expect(m.length).toBe(36); expect(Buffer.from(m.subarray(0, 4)).toString()).toBe(ANCHOR_PREFIX);
  });
  it('tamper: a seal removed, added or altered', () => {
    expect(verifyDay({ ...bundle1, seals: day1.slice(1) }).ok).toBe(false);
    expect(verifyDay({ ...bundle1, seals: [...day1, mk(99, '2026-12-04')] }).ok).toBe(false);
    const alt = structuredClone(day1); alt[2]!.receipt.actor = 'evil';
    expect(verifyDay({ ...bundle1, seals: alt }).ok).toBe(false);
  });
  it('tamper: the signed root, the count or the date', () => {
    const t = structuredClone(d1.signed); t.record.merkleRoot = '11'.repeat(32);
    expect(verifyDayRootSig(t)).toBe(false); expect(verifyDay({ ...bundle1, signed: t }).ok).toBe(false);
    const c = structuredClone(d1.signed); c.record.count = 7; expect(verifyDay({ ...bundle1, signed: c }).ok).toBe(false);
    const dt = structuredClone(d1.signed); dt.record.date = '2026-12-06'; expect(verifyDay({ ...bundle1, signed: dt }).ok).toBe(false);
  });
  it('tamper: signature bit flip and wrong pinned key', () => {
    const t = structuredClone(d1.signed); t.sig = (t.sig[0] === '0' ? '1' : '0') + t.sig.slice(1);
    expect(verifyDayRootSig(t)).toBe(false);
    expect(verifyDay(bundle1, { pinnedHistoryKeySha256: '00'.repeat(32) }).ok).toBe(false);
  });
  it('Ed25519 is irrelevant: a seal whose Ed25519 half is destroyed still verifies in the day check, a broken ML-DSA half does not', () => {
    const s = structuredClone(day1); s[0]!.ed25519.sig = '00'.repeat(64);
    // the Merkle id changes with the envelope, so rebuild the day over the modified seal
    const d = buildDay('2026-12-04', s, hk, null);
    expect(verifyDay({ signed: d.signed, seals: s }).ok).toBe(true);
    const s2 = structuredClone(day1); s2[0]!.mldsa65.sig = s2[0]!.mldsa65.sig.slice(0, -2) + (s2[0]!.mldsa65.sig.endsWith('ff') ? '00' : 'ff');
    const d2b = buildDay('2026-12-04', s2, hk, null); expect(verifyDay({ signed: d2b.signed, seals: s2 }).ok).toBe(false);
  });
  it('tamper: broken chain link (previous record swapped or missing)', () => {
    const other = buildDay('2026-12-03', [mk(50, '2026-12-03')], hk, null).signed;
    expect(verifyDay({ ...bundle2, previous: other }).ok).toBe(false);
    expect(verifyDay({ ...bundle2, previous: null }).ok).toBe(false);
    const foreign = buildDay('2026-12-04', day1, generateHistoryKeys(), null).signed;
    expect(verifyDay({ ...bundle2, previous: foreign }).ok).toBe(false);
  });
  it('measures SLH-DSA sizes and timings (informational)', () => {
    const t0 = performance.now(); const s = buildDay('2026-12-04', day1, hk, null).signed; const sign = performance.now() - t0;
    const t1 = performance.now(); verifyDayRootSig(s); const ver = performance.now() - t1;
    console.log(`SLH-DSA-SHA2-128s: pk ${s.pk.length / 2} B, sig ${s.sig.length / 2} B, sign ${sign.toFixed(0)} ms, verify ${ver.toFixed(1)} ms`);
    expect(s.sig.length / 2).toBe(7856);
  });
}, 120_000);
