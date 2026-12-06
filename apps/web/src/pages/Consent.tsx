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
        <pre className="hash mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-raise p-2 text-[13px]" data-testid="consent-blob">{blob}</pre>
      </Card>}
      <Card>
        <h2 className="headline text-[21px]">Two ways to say yes</h2>
        <div className="mt-2 grid gap-3 text-sm md:grid-cols-2">
          <div className="rounded-xl border border-signal/60 p-3"><p className="font-semibold">Default: wallet signature <code>consent_wallet</code></p>
            <p className="mt-1 text-muted">This page. The owner's Concordium Wallet signs the exact question (agent, wage, worker, deadline, task hash). QHands checks the signature against the keys the chain holds for the owner account. No transaction, no fee. One hire, within one hour; a second use is refused as a replay.</p></div>
          <div className="rounded-xl border border-line p-3"><p className="font-semibold">On-chain anchor <code>consent_tx</code></p>
            <p className="mt-1 text-muted">The owner account sends a RegisterData transaction carrying <code>QHC1</code> + the SHA-256 of the exact question. Anyone can recheck it on the explorer later, without trusting QHands. It costs one transaction fee and is also single-use. Recorded run: <a className="underline" href="https://ccdexplorer.io/testnet/transaction/264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993" target="_blank" rel="noreferrer">264b335c…3993</a> (agent-to-agent hire above the cap; the replay was refused).</p></div>
        </div>
        <p className="mt-2 text-[13px] text-muted">The agent passes one of the two to <code>hire_human</code> or <code>hire_agent</code>. Concordium's Human Consent Request in the ID App is on Concordium's roadmap; QHands does not use it yet.</p>
      </Card>
      <Card>
        <h2 className="headline text-[21px]">Recorded run</h2>
        <p className="mt-1 text-sm">Owner <code className="hash">3a822…rHx1A</code> signed consent for agent 1716 to hire a verified human for 2 EUDemo (cap 1). The hosted MCP <code>hire_human</code> then created task{' '}
          <a className="underline" href="https://qhands-api.onrender.com/tasks/T-fd1bd44c44" target="_blank" rel="noreferrer">T-fd1bd44c44</a> (custody v2, posted). Using the same signature again was refused (replayed), and the same hire without consent was refused (consent_required).
          A posted task has no on-chain transaction until a worker accepts. The first attempt failed before any task existed (agent control proof missing on the hosted agent) and spent the entry; it was fixed so consent is used up only after a successful hire. Full record: <code>evidence/wallet-consent-2026-12-05T01-49Z.json</code>.</p>
      </Card>
    </div>
  );
}
