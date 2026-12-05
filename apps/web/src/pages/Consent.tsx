import { useEffect, useState } from 'react';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { short } from '../lib/format';
import { signMessageWithWallet } from '../lib/wallet';
import { Btn, Card, ErrorBox, PageHead } from '../components/ui';

const Msg = z.object({ required: z.boolean(), capMicro: z.string(), owner: z.string(), issuedAt: z.string(), message: z.string(), signWith: z.string(), questionHash: z.string() });
const eud = (m: string) => (Number(m) / 1e6).toString();

/** Wallet consent for a hire above the wage cap: the agent owner signs the exact question in their own Concordium wallet. The question comes from the agent in the URL hash. */
export default function Consent() {
  const [q, setQ] = useState<any>(null); const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [step, setStep] = useState(''); const [blob, setBlob] = useState<string | null>(null);
  useEffect(() => { try { setQ(JSON.parse(atob(window.location.hash.slice(1).replace(/-/g, '+').replace(/_/g, '/')))); } catch { setErr('This link carries no readable hire question. Ask the agent for the consent link again.'); } }, []);
  const approve = async () => {
    setBusy(true); setErr(null); setBlob(null);
    try {
      setStep('Asking QHands for the exact text to sign…');
      const m = await api('/consent/wallet-message', Msg, { method: 'POST', body: q });
      setStep(`Approve "Sign message" in your Concordium wallet with the owner account ${short(m.signWith, 8, 6)}…`);
      const signature = await signMessageWithWallet(m.signWith, m.message);
      setStep('Checking the signature against the owner account keys on chain…');
      await api('/consent/wallet-verify', undefined, { method: 'POST', body: { question: q, issuedAt: m.issuedAt, signature } });
      setBlob(JSON.stringify({ issuedAt: m.issuedAt, signature }));
    } catch (e) { setErr(plain(e)); } finally { setBusy(false); setStep(''); }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHead title="Approve this hire" lead="A wage above the cap needs the agent owner's own approval. Your wallet signs exactly the question below; nothing is sent to the chain and no fee is paid." />
      {err && <ErrorBox>{err}</ErrorBox>}
      {q && <Card>
        <dl className="grid gap-1 text-sm">
          <div><dt className="inline font-semibold">Agent token: </dt><dd className="inline">{q.agentToken}</dd></div>
          <div><dt className="inline font-semibold">Wage: </dt><dd className="inline">{eud(q.wageMicro)} EUDemo (test token)</dd></div>
          <div><dt className="inline font-semibold">Task: </dt><dd className="inline">{q.task}</dd></div>
          <div><dt className="inline font-semibold">Worker: </dt><dd className="inline">{q.worker}</dd></div>
          <div><dt className="inline font-semibold">Deadline: </dt><dd className="inline">{q.deadline}</dd></div>
        </dl>
        <div className="mt-3"><Btn tone="primary" onClick={approve} busy={busy}>Approve with Concordium Wallet</Btn></div>
        {step && <p className="mt-2 text-sm text-muted">{step}</p>}
      </Card>}
      {blob && <Card>
        <h2 className="headline text-[21px]">Approved and verified</h2>
        <p className="mt-1 text-sm">The signature checks out against the keys the chain holds for your account. Give this to the agent as <code>consent_wallet</code>; it works for this one hire, within one hour.</p>
        <pre className="hash mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-raise p-2 text-xs" data-testid="consent-blob">{blob}</pre>
      </Card>}
    </div>
  );
}
