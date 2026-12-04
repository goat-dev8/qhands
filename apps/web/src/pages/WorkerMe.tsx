import { realRunSteps } from '../lib/realRun';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, plain, ApiError } from '../lib/api';
import { DemoStatusSchema } from '../lib/types';
import { getWorkerAccount, setWorkerAccount } from '../lib/worker';
import { detectWallet, verifyWithConcordium, connectWalletAccount, ensureWalletForAccount, walletSiteState, type SiteState, type VerifyOutcome, type WalletInfo } from '../lib/wallet';
import { checkReceipt } from '../lib/receipt';
import { short, EXPLORER_ACCOUNT } from '../lib/format';
import { Btn, Card, ErrorBox, Flap, Sk, Source, Tag, TeamDemo, TxLink } from '../components/ui';
import type { HybridEnvelope } from '@qhands/receipt';

const Me = z.object({
  account: z.string(), verification: z.object({ level: z.string(), ok: z.boolean(), label: z.string(), reason: z.string().nullable(), record: z.object({ vaaTx: z.string(), expiresMs: z.number(), residence: z.string() }).passthrough().nullable().optional() }),
  balance: z.object({ exists: z.boolean(), ccd: z.string(), eudemo: z.string(), allowListed: z.boolean() }).nullable(), balanceSource: z.string().nullable(),
  tasks: z.array(z.object({ id: z.string(), status: z.string(), wage: z.string(), txs: z.object({ release: z.object({ hash: z.string() }).nullable() }).passthrough(), receipt: z.any().nullable(), receiptHash: z.string().nullable() }).passthrough()),
});

export default function WorkerMe() {
  const [account, setAcc] = useState(getWorkerAccount() ?? ''); const [draft, setDraft] = useState('');
  const demo = useQuery({ queryKey: ['demo-status'], retry: 0, queryFn: () => api('/demo/status', DemoStatusSchema) });
  const me = useQuery({ queryKey: ['me', account], enabled: account.length === 50, retry: 0, queryFn: () => api(`/worker/${account}`, Me) });
  const [wallet, setWallet] = useState<WalletInfo | null>(null); const [out, setOut] = useState<VerifyOutcome | null>(null); const [busy, setBusy] = useState(false); const [step, setStep] = useState('');
  useEffect(() => { void detectWallet().then(setWallet); }, []);
  // what the wallet itself says about this site (never a popup): the Connect step is ticked from this, not from the saved account alone
  const [site, setSite] = useState<SiteState | null>(null); const [connMsg, setConnMsg] = useState('');
  const refreshSite = () => { if (wallet?.present) void walletSiteState().then(setSite); else setSite(null); };
  useEffect(refreshSite, [wallet?.present, account]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (a: string) => { setWorkerAccount(a); setAcc(a); setDraft(''); };
  const verify = async () => {
    setBusy(true);
    try {
      setOut(await verifyWithConcordium(account, async (path, body) => {
        try { return { status: 200, body: await api(path, undefined, { method: 'POST', body }) }; } catch (e) { return e instanceof ApiError ? { status: e.status, body: e.body } : Promise.reject(e); }
      }, setStep));
      void me.refetch(); refreshSite();
    } catch (e) { setOut({ status: 'error', message: plain(e) }); } finally { setBusy(false); setStep(''); }
  };
  const level = me.data?.verification.level;
  const isDemo = !!account && account === demo.data?.team.workerAccount;
  const connected = isDemo || !!(site?.connected && site.accounts.includes(account));
  const { steps, current: cur } = realRunSteps(account, level, me.data?.tasks ?? [], connected); // progress from real data only
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="headline text-[40px] sm:text-[56px]">My account</h1>
      <ol className="grid grid-cols-5 gap-1.5 text-[12.5px] leading-tight" aria-label="Real run with your Concordium Wallet">
        {steps.map(([n, d], i) => (
          <li key={n} aria-current={i === cur ? 'step' : undefined} className={`rounded-lg border px-2 py-2 ${d ? 'border-ok/50 text-ok-text' : i === cur ? 'border-signal text-ink' : 'border-line text-muted'}`}><span className="num block text-[11.5px] text-muted">{d ? '✓ ' : ''}{i + 1}</span>{n}</li>
        ))}
      </ol>
      <p className="text-sm text-muted">Real run on Concordium testnet with your own wallet account. Steps 3 to 5 happen on <Link className="underline" to="/w">Tasks near you</Link> and the task page.</p>
      <Card>
        <h2 className="headline text-[21px]">Payout account</h2>
        {account ? <p className="mt-1 text-sm">Wages are paid to <a className="hash underline" href={EXPLORER_ACCOUNT(account)} target="_blank" rel="noreferrer">{short(account, 8, 6)} ↗</a> <button className="ml-2 font-semibold underline" onClick={() => save('')}>change</button></p>
          : <p className="mt-1 text-sm text-muted">No account set. Tasks need an account that can receive the EUDemo test token (allow-listed on testnet).</p>}
        {!account && (
          <div className="mt-3 space-y-3">
            {wallet?.present && <Btn tone="ink" onClick={() => void connectWalletAccount().then(a => a && save(a)).catch(() => undefined)}>Connect wallet (use its account)</Btn>}
            {demo.data && <Btn tone="quiet" onClick={() => save(demo.data!.team.workerAccount)}>Use the TEAM DEMO worker account</Btn>}
            <div><label className="text-sm font-medium" htmlFor="acc">Or paste a testnet account address</label>
              <div className="mt-1 flex gap-2"><input id="acc" value={draft} onChange={e => setDraft(e.target.value.trim())} className="hash min-h-11 min-w-0 flex-1 rounded-xl border border-control bg-card px-3 text-sm" placeholder="50 characters, starts with 3 or 4" />
                <Btn tone="quiet" disabled={draft.length !== 50} onClick={() => save(draft)}>Use</Btn></div></div>
          </div>
        )}
        {account && account === demo.data?.team.workerAccount && <p className="mt-2"><TeamDemo /></p>}
        {account && !isDemo && wallet?.present && (
          <div className="mt-2 text-sm" role="status">
            {connected ? <p className="text-ok-text">✓ Your wallet has this site connected with this account.</p>
              : <><p className="text-muted">{site === null ? 'Asking the wallet…' : site.connected ? `The wallet allows this site to use ${site.accounts.map(a => short(a, 8, 6)).join(', ')}, not this payout account.` : 'The wallet does not have this site connected (or the connection was removed).'}</p>
                <Btn tone="ink" onClick={() => { setConnMsg(''); void ensureWalletForAccount(account).then(r => { if (!r.ok) setConnMsg(r.message); refreshSite(); }); }}>Connect wallet to this site</Btn></>}
            {connMsg && <div className="mt-2"><ErrorBox>{connMsg}</ErrorBox></div>}
          </div>
        )}
      </Card>
      {account && (
        <Card>
          <div className="flex flex-wrap items-center gap-2"><h2 className="headline text-[21px]">Verification</h2>{me.data && <Source />}</div>
          {me.isLoading && <Sk className="mt-2 h-10 w-full" />}
          {me.isError && <div className="mt-2"><ErrorBox>{plain(me.error)}</ErrorBox></div>}
          {me.data && (
            <div className="mt-2 space-y-2 text-sm">
              <p><Tag kind={level === 'V1' ? 'pass' : 'dev'}>{level === 'V1' ? 'Verified (V1)' : level === 'DEV_DEMO' ? 'TEAM DEMO' : 'Not verified'}</Tag> {me.data.verification.label}. {me.data.verification.ok ? '' : me.data.verification.reason}</p>
              {me.data.verification.record && <p className="text-muted">Worker record on chain: audit record <TxLink hash={me.data.verification.record.vaaTx} /></p>}
              {level !== 'V1' && <p className="text-muted">Verify once with Concordium Verify &amp; Access: you prove you are 18 or older and reveal your country of residence. Nothing else leaves your wallet.</p>}
              {level !== 'V1' && (wallet === null ? <Sk className="h-11 w-full" /> : !wallet.present ? (
                <p className="rounded-xl border border-line p-2 text-muted">No Concordium Browser Wallet in this browser. <a className="underline" href="https://chromewebstore.google.com/detail/concordium-wallet/mnnkpffndmickbiakofclnpoiajlegmg" target="_blank" rel="noreferrer">Install it ↗</a>, switch it to Testnet, create a testnet identity and account, then reload this page.</p>
              ) : !wallet.supportsV1 ? (
                <p className="rounded-xl border border-line p-2 text-muted">{wallet.reason} Update the wallet to 2.9 or newer, then reload.</p>
              ) : (
                <Btn tone="ink" busy={busy} onClick={verify}>Verify with Concordium</Btn>
              ))}
              {step && <p role="status" className="text-muted">{step}</p>}
              {out?.status === 'pending' && <p role="status" className="rounded-xl border border-line bg-amber-tint p-2 text-amber-text"><strong>Pending:</strong> {out.reason}</p>}
              {out?.status === 'recorded' && <div role="status" className="space-y-1 text-ok-text"><p><strong>Recorded.</strong> V1 record until {new Date(out.expiresMs).toISOString().slice(0, 10)}, residence {out.residence}.</p>
                <p className="flex flex-wrap gap-2 text-muted">Request <TxLink hash={out.vraTx.hash} /> Audit <TxLink hash={out.vaaTx.hash} /> Worker record <TxLink hash={out.recordTx.hash} /></p></div>}
              {out?.status === 'refused' && <ErrorBox>Refused ({out.code}): {out.message}</ErrorBox>}
              {out?.status === 'error' && <ErrorBox>{out.message}</ErrorBox>}
            </div>
          )}
        </Card>
      )}
      {me.data && (
        <Card>
          <h2 className="headline text-[21px]">Balance</h2>
          {me.data.balance ? <><p className="mt-1 text-sm"><Flap acc value={me.data.balance.eudemo} className="text-[34px]" label={`${me.data.balance.eudemo} EUDemo`} /> EUDemo <Source /></p>
            <p className="text-sm text-muted">CCD: <span className="num">{me.data.balance.ccd}</span>. Fees are sponsored, you never need CCD.</p></> : <p className="text-sm text-muted">Balance unavailable on this server.</p>}
        </Card>
      )}
      {me.data && (
        <Card>
          <h2 className="headline text-[21px]">Signed proofs</h2>
          {me.data.tasks.filter(t => t.receipt).length === 0 && <p className="mt-1 text-sm text-muted">No signed proof yet. One appears after a task is paid.</p>}
          <ul className="mt-2 space-y-2">{me.data.tasks.filter(t => t.receipt).map(t => { const c = checkReceipt(t.receipt as HybridEnvelope, { recordedHash: t.receiptHash }); return (
            <li key={t.id} className="flex flex-wrap items-center gap-2 text-sm"><span className="hash">{t.id}</span><Tag kind={c.verdict.ok ? 'pass' : 'fail'}>hybrid verify {c.verdict.ok ? '✔' : 'FAILS'}</Tag><span className="text-muted">checked in your browser</span>{t.txs.release && <TxLink hash={t.txs.release.hash} />}</li>); })}</ul>
        </Card>
      )}
    </div>
  );
}
