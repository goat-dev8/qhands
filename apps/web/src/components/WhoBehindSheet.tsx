import { useEffect, useRef } from 'react';
import type { Who } from '../lib/types';
import { EXPLORER_ACCOUNT, short } from '../lib/format';
import { Check, Mono, Sk, Source, Tag, TxLink } from './ui';
import type { AgentProofs } from '../lib/agentProofs';

/** "Who's behind this agent": everything a worker should see before accepting. Reads are read just now (registry <12802,0> and the card host). Identity facts only: no ratings, no counts of past tasks (reputation is not a trust primitive). */
export function WhoBehindSheet({ who, loading, error, proofs, proofsLoading, onClose, title = "Who's behind this agent" }: { who?: Who; loading?: boolean; error?: string; proofs?: AgentProofs; proofsLoading?: boolean; onClose: () => void; title?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const valid = who?.badge.state === 'valid';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center" onClick={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_30px_80px_rgba(0,0,0,.6)] sm:rounded-3xl">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line sm:hidden" aria-hidden />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="headline text-[26px]">{title}</h2>
          <button onClick={onClose} className="min-h-11 min-w-11 rounded-lg text-lg font-bold hover:bg-raise" aria-label="Close">✕</button>
        </div>
        {loading && <div className="space-y-3" aria-label="Loading"><Sk className="h-6 w-2/3" /><Sk className="h-5 w-full" /><Sk className="h-5 w-5/6" /><Sk className="h-5 w-3/4" /></div>}
        {error && <p role="alert" className="rounded-xl border border-bad bg-bad-tint p-3 text-sm text-bad-text">{error}</p>}
        {who && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="headline text-[34px]">Agent #{who.agentToken}</span>
              <Source title="Read from the CIS-8004 agent registry <12802,0> and the agent card host just now" />
            </div>
            <ul className="space-y-2">
              <Check ok={valid ? true : who.badge.state === 'unknown' ? null : false}>
                <strong>Badge {valid ? 'valid' : who.badge.state}</strong> <span className="text-muted">({who.badge.reason})</span>
              </Check>
              <Check ok={who.cardHashMatch}>Agent card hash {who.cardHashMatch ? 'matches' : who.cardHashMatch === null ? 'could not be compared with' : 'does NOT match'} the hash on chain</Check>
              <Check ok={who.registryAgeDays !== null ? true : null}>On the registry for <strong className="num">{who.registryAgeDays ?? '?'}</strong> days{who.registeredAt ? ` (since ${who.registeredAt.slice(0, 10)})` : ''}</Check>
              <PqRow who={who} />
            </ul>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Identity (owner)</dt>
              <dd>{(who.controls?.identityOwner.account ?? who.ownerAccount) ? <a className="hash underline" href={EXPLORER_ACCOUNT((who.controls?.identityOwner.account ?? who.ownerAccount)!)} target="_blank" rel="noreferrer" aria-label={`identity (owner) account ${(who.controls?.identityOwner.account ?? who.ownerAccount)} on the explorer`}>{short((who.controls?.identityOwner.account ?? who.ownerAccount)!, 8, 6)} ↗</a> : <span className="text-muted">not set</span>}<span className="block text-[13px] text-muted">Owns the registry token; can change the card and the payment wallet.</span></dd>
              <dt className="text-muted">Signing key</dt>
              <dd>{who.controls?.signer.account ? <a className="hash underline" href={EXPLORER_ACCOUNT(who.controls?.signer.account!)} target="_blank" rel="noreferrer" aria-label={`signing key account ${who.controls?.signer.account} on the explorer`}>{short(who.controls?.signer.account!, 8, 6)} ↗</a> : <span className="text-muted">not set</span>}<span className="block text-[13px] text-muted">Signs this agent's hire requests and funds its escrows.</span></dd>
              <dt className="text-muted">Payment wallet</dt>
              <dd>{who.controls?.paymentWallet.account ? <a className="hash underline" href={EXPLORER_ACCOUNT(who.controls.paymentWallet.account)} target="_blank" rel="noreferrer" aria-label={`payment wallet ${who.controls.paymentWallet.account} on the explorer`}>{short(who.controls.paymentWallet.account, 8, 6)} ↗</a> : <span className="text-muted">not set</span>} {who.controls && <Tag kind={who.controls.paymentWallet.separateFromOwner ? 'pass' : 'neutral'}>{who.controls.paymentWallet.separateFromOwner ? 'separate from owner' : 'same as owner'}</Tag>}<span className="block text-[13px] text-muted">Where this agent's own payments are routed.</span></dd>
              <dt className="text-muted">Token</dt>
              <dd><Mono>12802,0 / {who.agentToken}</Mono></dd>
            </dl>
            <VerifiedOwner proofs={proofs} loading={!!proofsLoading} />
            {who.authority && <p className="text-[13px] text-muted"><strong>Authority:</strong> owner and status re-read from finalized chain state ({who.authority.status ?? '?'}, owner {who.authority.ownerAccount ? short(who.authority.ownerAccount, 6, 4) : '?'}). <strong>Convenience:</strong> Concordium's hosted registry check says {who.convenience?.state ?? 'unavailable'}{who.ownerAgrees === true ? ', and its owner agrees with the chain' : who.ownerAgrees === false ? ', but its owner DIFFERS from the chain (trust the chain)' : ''}.</p>}
            <p className="text-[13px] text-muted">{who.note ?? 'Read from the registry directly. "unknown" means the read failed, not that the agent is bad.'}</p>
            <a className="inline-flex min-h-11 items-center text-sm font-semibold underline" href="https://ccdexplorer.io/testnet/instance/12802/0" target="_blank" rel="noreferrer">Open the registry contract on the explorer ↗</a>
          </div>
        )}
      </div>
    </div>
  );
}

/** The verified human behind the agent: the registry owner's Verify & Access anchors, read from the API just now, with explorer links. Only what is recorded is shown. */
function VerifiedOwner({ proofs, loading }: { proofs?: AgentProofs; loading: boolean }) {
  const p = proofs?.ownerProof, b = proofs?.businessProof;
  return (
    <section aria-label="Verified human behind this agent" className="space-y-2 rounded-xl border border-line p-3">
      <h3 className="text-sm font-semibold">Verified human behind this agent</h3>
      {loading && <p className="text-[13px] text-muted">Reading the owner's anchors from the API…</p>}
      {!loading && !p && <p className="text-[13px] text-muted"><Tag kind="neutral">not proven</Tag> No owner proof is recorded for this agent token on this API.</p>}
      {p && (
        <div className="space-y-1 text-sm">
          <p><Tag kind={p.expired ? 'fail' : 'pass'}>{p.expired ? 'expired' : 'verified owner'}</Tag> <strong>Proves:</strong> the owner account {short(p.owner, 8, 6)} is controlled by a verified adult (18 or older); the presentation also revealed the country of residence. It does not reveal who. Valid until {p.validUntil.slice(0, 10)}.</p>
          <p className="text-[13px]">Request anchor (VRA) <TxLink hash={p.vraTx.hash} label="VRA" /> · audit anchor (VAA) <TxLink hash={p.vaaTx.hash} label="VAA" />{p.bindingTx && <> · owner binding (QHO1) <TxLink hash={p.bindingTx.hash} label="QHO1" /></>}</p>
        </div>
      )}
      {b && (
        <div className="space-y-1 text-sm">
          <p><Tag kind="dev">test identity</Tag> <strong>Business:</strong> {b.legalName}{b.legalCountry ? ` (${b.legalCountry})` : ''}, designated by the owner. Issuer: {b.issuerIdp === 2 ? 'test issuer (Test IDP Business, id 2)' : b.issuer}. On testnet, Concordium provides Test IDP (Business) for company identities (Concordium team guidance, 3 Dec 2026). On mainnet the same flow uses Global FinReg. The legal name is test data, not checked against a company register.</p>
          <p className="text-[13px]">Audit anchor (VAA) <TxLink hash={b.vaaTx.hash} label="VAA" />{b.bindingTx && <> · designation binding (QHB1) <TxLink hash={b.bindingTx.hash} label="QHB1" /></>}{b.expired && <> · <Tag kind="fail">expired</Tag></>}</p>
        </div>
      )}
    </section>
  );
}

/** The agent's post-quantum signature. The API may not provide it yet; then we say so instead of guessing. */
function PqRow({ who }: { who: Who }) {
  const known = typeof who.pq_signed === 'boolean';
  return (
    <Check ok={known ? who.pq_signed! : null}>
      {known ? (who.pq_signed ? <><strong>PQ-signed by agent</strong> (ML-DSA key <Mono>{short(who.ml_dsa_key_hash ?? '', 8, 6)}</Mono>)</> : <><strong>Not PQ-signed</strong> by this agent</>) : <><strong>PQ-signed by agent: not yet.</strong> <span className="text-muted">The API does not report an ML-DSA key for this agent yet.</span></>}
    </Check>
  );
}
