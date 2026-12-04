import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, plain } from '../lib/api';
import { short } from '../lib/format';
import { detectWallet, verifyWithConcordium, type VerifyOutcome, type WalletInfo } from '../lib/wallet';
import { Btn, Card, ErrorBox, PageHead, TxLink } from '../components/ui';
import { OwnerProofCard, OwnerProofSchema } from '../components/OwnerProofCard';

export default function OwnerProof() {
  const { token = '' } = useParams(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['owner-proof', token], retry: 0, queryFn: () => api(`/agents/${token}/owner-proof`, OwnerProofSchema) });
  const [wallet, setWallet] = useState<WalletInfo | null>(null); const [out, setOut] = useState<VerifyOutcome | null>(null); const [busy, setBusy] = useState(false); const [step, setStep] = useState('');
  useEffect(() => { void detectWallet().then(setWallet); }, []);
  const owner = q.data?.registryOwner ?? ''; const num = q.data?.token ?? token;
  const go = async () => {
    setBusy(true); setOut(null);
    try {
      const r = await verifyWithConcordium(owner, async (path, body) => {
        try { return { status: 200, body: await api(path, undefined, { method: 'POST', body }) }; } catch (e) { return e instanceof ApiError ? { status: e.status, body: e.body } : Promise.reject(e); }
      }, setStep, undefined, { request: `/agents/${token}/owner-proof/request`, present: `/agents/${token}/owner-proof/present` });
      setOut(r); void qc.invalidateQueries({ queryKey: ['owner-proof', token] });
    } catch (e) { setOut({ status: 'error', message: plain(e) }); } finally { setBusy(false); setStep(''); }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHead title={<>Prove who owns agent #{num}</>} lead={<>The owner account of an agent shows a Concordium Verify &amp; Access presentation from its own wallet. The QHands verifier checks it, anchors it on chain and binds it to this agent. Nobody learns who the owner is.</>} />
      <Card>
        <h2 className="headline text-[21px]">Steps</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          <li>Open the Concordium Browser Wallet and select the owner account <span className="hash">{owner ? short(owner, 8, 6) : '…'}</span>.</li>
          <li>Press the button below. The wallet asks you to connect this site with that account, then to approve a presentation (age 18 or older, country of residence). In the wallet dialog, open the account selector and pick the owner account again if it shows another one.</li>
          <li>The page then shows the request anchor, the audit anchor and the binding anchor. Limit: {q.data?.perAccountPerDay ?? 3} requests per account per UTC day.</li>
        </ol>
        <div className="mt-3">
          {wallet && !wallet.present && <ErrorBox>No Concordium wallet found in this browser.</ErrorBox>}
          {wallet?.present && !wallet.supportsV1 && <ErrorBox>{wallet.reason ?? 'This wallet does not support Verify & Access V1.'}</ErrorBox>}
          <Btn tone="primary" busy={busy} disabled={!owner || !wallet?.present || !wallet.supportsV1} onClick={() => void go()}>Prove ownership of agent #{num}</Btn>
          {busy && step && <p role="status" className="mt-2 text-sm text-muted">{step}</p>}
        </div>
        {out?.status === 'recorded' && <p role="status" className="mt-3 text-sm text-ok-text"><strong>Proven.</strong> Residence {out.residence}. {out.vaaTx?.hash && <>Audit <TxLink hash={out.vaaTx.hash} label="VAA" /></>}{out.recordTx?.hash && <> · binding <TxLink hash={out.recordTx.hash} label="binding" /></>}.</p>}
        {out?.status === 'refused' && <div className="mt-3"><ErrorBox><strong>Refused ({out.code}).</strong> {out.message}</ErrorBox></div>}
        {out?.status === 'error' && <div className="mt-3"><ErrorBox>{out.message}</ErrorBox></div>}
        {out?.status === 'pending' && <div className="mt-3"><ErrorBox>{out.reason}</ErrorBox></div>}
      </Card>
      <OwnerProofCard token={token} />
      <p className="text-sm"><Link className="underline" to={`/agents/${token}`}>← Agent console</Link></p>
    </div>
  );
}
