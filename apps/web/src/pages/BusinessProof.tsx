import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, ApiError, plain } from '../lib/api';
import { short } from '../lib/format';
import { detectWallet, signMessageWithWallet, verifyWithConcordium, type VerifyOutcome, type WalletInfo } from '../lib/wallet';
import { Btn, Card, ErrorBox, PageHead, TxLink } from '../components/ui';
import { BusinessProofSchema } from '../components/BusinessProofCard';
import { OwnerProofCard } from '../components/OwnerProofCard';

const ACCOUNT = /^[1-9A-HJ-NP-Za-km-z]{50}$/;

/**
 * Business owner proof. Step 1: the registry owner account signs, in its own wallet, a message that designates one business account.
 * Step 2: that business account answers a Verify & Access request revealing its business identity's legal name and legal country.
 */
export default function BusinessProof() {
  const { token = '' } = useParams(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['business-proof', token], retry: 0, queryFn: () => api(`/agents/${token}/business-proof`, BusinessProofSchema) });
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [biz, setBiz] = useState(''); const [busy, setBusy] = useState<'' | 'designate' | 'present'>(''); const [step, setStep] = useState('');
  const [desigErr, setDesigErr] = useState<string | null>(null); const [out, setOut] = useState<VerifyOutcome | null>(null);
  useEffect(() => { void detectWallet().then(setWallet); }, []);
  useEffect(() => { const d = q.data?.designation?.businessAccount; if (d && !biz) setBiz(d); }, [q.data?.designation?.businessAccount]); // eslint-disable-line react-hooks/exhaustive-deps
  const owner = q.data?.registryOwner ?? ''; const num = q.data?.token ?? token;
  const designated = !!q.data?.designation && q.data.designation.businessAccount === biz && q.data.designation.owner === owner;
  const post = async (path: string, body: unknown) => { try { return { status: 200, body: await api(path, undefined, { method: 'POST', body }) }; } catch (e) { return e instanceof ApiError ? { status: e.status, body: e.body } : Promise.reject(e); } };

  const designate = async () => {
    setBusy('designate'); setDesigErr(null);
    try {
      setStep('Asking QHands for the designation message…');
      const m = await api(`/agents/${token}/business-proof/designation`, z.object({ message: z.string(), signWith: z.string() }), { method: 'POST', body: { businessAccount: biz } });
      setStep(`Approve "Sign message" in your Concordium wallet with the owner account ${short(m.signWith, 8, 6)}…`);
      const signature = await signMessageWithWallet(m.signWith, m.message);
      setStep('Checking the signature against the owner account keys on chain…');
      await api(`/agents/${token}/business-proof/designate`, undefined, { method: 'POST', body: { message: m.message, signature } });
      await qc.invalidateQueries({ queryKey: ['business-proof', token] });
    } catch (e) { setDesigErr(plain(e)); } finally { setBusy(''); setStep(''); }
  };
  const present = async () => {
    setBusy('present'); setOut(null);
    try {
      const r = await verifyWithConcordium(biz, post, setStep, undefined, { request: `/agents/${token}/business-proof/request`, present: `/agents/${token}/business-proof/present` }, 'Verifying the business presentation and anchoring the binding (about a minute)…');
      setOut(r); void qc.invalidateQueries({ queryKey: ['business-proof', token] }); void qc.invalidateQueries({ queryKey: ['owner-proof', token] });
    } catch (e) { setOut({ status: 'error', message: plain(e) }); } finally { setBusy(''); setStep(''); }
  };
  const walletOk = !!wallet?.present && wallet.supportsV1;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHead title={<>Prove the business behind agent #{num}</>} lead={<>The owner account of an agent names one business account in its own wallet. That business account shows the legal name of its business identity with Concordium Verify &amp; Access. The QHands verifier checks it with the node, anchors it, and binds it to this agent.</>} />
      <Card>
        <p className="text-sm"><strong>Testnet note.</strong> On testnet, business identities come from <em>Test IDP (Business)</em>, an identity provider that issues simulated business identities (Global FinReg Testnet is the other business provider). A legal name from Test IDP (Business) is test data typed when the identity was created; it is not checked against a company register.</p>
      </Card>
      <Card>
        <h2 className="headline text-[21px]">1. The owner designates the business account</h2>
        <label className="mt-2 block text-sm font-semibold" htmlFor="biz">Business account (an account opened on a business identity)</label>
        <input id="biz" className="hash mt-1 w-full rounded-lg border border-line bg-raise p-2 text-sm" value={biz} onChange={e => setBiz(e.target.value.trim())} placeholder="4o7cu7dR…" />
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          <li>In the Concordium Browser Wallet, connect this site with the owner account <span className="hash">{owner ? short(owner, 8, 6) : '…'}</span> and the business account.</li>
          <li>Press the button. The wallet asks the owner account to <strong>sign a message</strong> (no transaction, no fee) naming agent #{num}, the owner and the business account.</li>
        </ol>
        <div className="mt-3">
          {wallet && !wallet.present && <ErrorBox>No Concordium wallet found in this browser.</ErrorBox>}
          {designated ? <p role="status" className="text-sm text-ok-text">Designated by the owner account at {q.data?.designation?.at.slice(0, 16).replace('T', ' ')} UTC.</p>
            : <Btn tone="primary" busy={busy === 'designate'} disabled={!owner || !ACCOUNT.test(biz) || biz === owner || !wallet?.present || !!busy} onClick={() => void designate()}>Sign the designation with the owner account</Btn>}
          {busy === 'designate' && step && <p role="status" className="mt-2 text-sm text-muted">{step}</p>}
          {desigErr && <div className="mt-2"><ErrorBox>{desigErr}</ErrorBox></div>}
        </div>
      </Card>
      <Card>
        <h2 className="headline text-[21px]">2. The business account shows its legal name</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          <li>Press the button. The wallet asks the business account <span className="hash">{ACCOUNT.test(biz) ? short(biz, 8, 6) : '…'}</span> to approve a presentation that reveals the <strong>legal name</strong> and <strong>legal country</strong> of its business identity. Nothing else.</li>
          <li>In the wallet dialog, open the account selector and pick the business account if it shows another one.</li>
          <li>The page then shows the request anchor, the audit anchor and the binding anchor. Limit: {q.data?.perAccountPerDay ?? 3} requests per account per UTC day.</li>
        </ol>
        <div className="mt-3">
          {wallet?.present && !wallet.supportsV1 && <ErrorBox>{wallet.reason ?? 'This wallet does not support Verify & Access V1.'}</ErrorBox>}
          <Btn tone="primary" busy={busy === 'present'} disabled={!designated || !walletOk || !!busy} onClick={() => void present()}>Show the legal name from the business account</Btn>
          {busy === 'present' && step && <p role="status" className="mt-2 text-sm text-muted">{step}</p>}
        </div>
        {out?.status === 'recorded' && <p role="status" className="mt-3 text-sm text-ok-text"><strong>Proven.</strong> Legal name {out.residence}. {out.vaaTx?.hash && <>Audit <TxLink hash={out.vaaTx.hash} label="VAA" /></>}{out.recordTx?.hash && <> · binding <TxLink hash={out.recordTx.hash} label="QHB1 binding" /></>}.</p>}
        {out?.status === 'refused' && <div className="mt-3"><ErrorBox><strong>Refused ({out.code}).</strong> {out.message}</ErrorBox></div>}
        {out?.status === 'error' && <div className="mt-3"><ErrorBox>{out.message}</ErrorBox></div>}
        {out?.status === 'pending' && <div className="mt-3"><ErrorBox>{out.reason}</ErrorBox></div>}
      </Card>
      <OwnerProofCard token={token} />
      <p className="text-sm"><Link className="underline" to={`/agents/${token}/owner`}>← Owner identity proof</Link> · <Link className="underline" to={`/agents/${token}`}>Agent console</Link></p>
    </div>
  );
}
