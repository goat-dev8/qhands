import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Knot } from '../design/Knot';
import { WorkJourney } from '../design/WorkJourney';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, plain, ApiError } from '../lib/api';
import { TaskSchema, WhoSchema } from '../lib/types';
import { eudemo, timeLeft, short, EXPLORER_ACCOUNT } from '../lib/format';
import { getCreds, getWorkerAccount, putCreds } from '../lib/worker';
import { loadOrCreateWorkerKey, loadOrCreateWorkerKeyB, sealPhoto, signDigest, captureDigest } from '../lib/crypto';
import { verifyBeforeSign, verifyWalletTx, type Pending } from '../lib/verifySign';
import { sendSponsoredWithWallet, walletPresent } from '../lib/wallet';
import { mayHaveLanded, pickUpWalletTx, withWalletTimeout, WalletTimeout, promptAlreadyOpen, proofHashFor } from '../lib/walletTx';
import { TaskState, nextAction } from '../components/TaskState';
import { Capture, type Captured } from '../components/Capture';
import { WhoBehindSheet } from '../components/WhoBehindSheet';
import { useAgentProofs } from '../lib/agentProofs';
import { Btn, Card, ErrorBox, Flap, Mono, Sk, Source, Tag, TxLink, linkBtn } from '../components/ui';
import { publicTitle } from '../components/ux/taskLabel';
const MapView = lazy(() => import('../components/MapView'));

const TaskEnv = z.object({ task: TaskSchema });

const noop = () => {};
export default function WorkerTask() {
  const { id = '' } = useParams(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['task', id], retry: 0, queryFn: () => api(`/tasks/${id}`, TaskEnv).then(r => r.task), refetchInterval: 2500 });
  const t = q.data; const account = getWorkerAccount(); const creds = getCreds(id);
  const [sheet, setSheet] = useState(false);
  const who = useQuery({ queryKey: ['who', id], enabled: sheet, retry: 0, queryFn: () => api(`/tasks/${id}/who`, WhoSchema) });
  const proofs = useAgentProofs(who.data?.agentToken);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const accept = useMutation({
    mutationFn: async () => {
      if (!account) throw new Error('Set your payout account first.');
      const key = loadOrCreateWorkerKey(id);
      const r = await api(`/tasks/${id}/accept`, z.object({ workerKey: z.string(), nonceWord: z.string(), nonceIssuedAt: z.string(), verification: z.object({ level: z.string(), label: z.string() }) }).passthrough(), { method: 'POST', body: { workerAccount: account, workerPublicKey: key.pub, workerPublicKeyB: loadOrCreateWorkerKeyB(id).pub } }); // custody v2: a second worker key (index 4)
      putCreds(id, { workerKey: r.workerKey, nonceWord: r.nonceWord, nonceIssuedAt: r.nonceIssuedAt, workerAccount: account });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['task', id] }),
  });

  // signing loop: only for the two requests a worker ever signs, and only after verifying each one
  const sealedHash = useRef<string | null>(null);
  const busySign = useRef(false); const seen = useRef(new Set<string>()); const walletHoldUntil = useRef(0);
  useEffect(() => {
    if (!t || !creds || !['accepted', 'escrow_funded', 'proof_submitted', 'approved'].includes(t.status) || refusal) return;
    const key = loadOrCreateWorkerKey(id, localStorage, true); const hasB = (t.custody?.version ?? 0) >= 2; const keyB = hasB ? loadOrCreateWorkerKeyB(id, localStorage, true) : null;
    const tick = async () => {
      if (busySign.current) return; busySign.current = true;
      try {
        const { pending } = await api(`/tasks/${id}/pending?role=worker`, z.object({ pending: z.array(z.any()) }), { headers: { 'x-worker-key': creds.workerKey } });
        for (const p of pending as Pending[]) {
          const tag = p.actionId + p.digest; if (seen.current.has(tag)) continue;
          // submit_proof: the photo was sealed on a phone, not in this tab: take its hash from what the server recorded at upload (the call must still carry exactly that hash)
          const proofSha = p.kind === 'policy_submit_proof' ? await proofHashFor(sealedHash.current ?? t.proof?.plaintextSha256, () => api(`/tasks/${id}/capture-info`, undefined) as Promise<any>) : (sealedHash.current ?? t.proof?.plaintextSha256 ?? null);
          if (p.kind === 'policy_submit_proof' && !proofSha) { setNote('Waiting for the photo hash from the phone upload…'); continue; }
          const v = await verifyBeforeSign(p, { myPub: key.pub, myPubB: keyB?.pub ?? null, custody: t.custody?.version ?? 1, taskId: id, agentAccount: t.agentAccount, escrow: t.escrowAccount, wageMicro: t.wageMicro, workerAccount: creds.workerAccount, policy: t.policy ?? null, proofSha256: proofSha });
          if (!v.ok) { setRefusal(`I refused to sign "${p.kind}": ${v.reason}`); return; }
          if (v.note) setNote(v.note); else setNote(`Verified before signing (${v.deep === 'recomputed' ? 'digest recomputed in your browser' : 'fields checked'}).`);
          const walletTx = (p as Pending & { walletTx?: string }).walletTx;
          if (walletTx && Date.now() < walletHoldUntil.current) continue; // the wallet did not answer a moment ago: wait before asking again
          if (walletTx && await walletPresent()) {
            // your own account sends this contract call: the Concordium Wallet asks you to sign it; the fee is sponsored
            const w = await verifyWalletTx(walletTx, p.digest);
            if (!w.ok) { setRefusal(`I refused to send "${p.kind}" to your wallet: ${w.reason}`); return; }
            seen.current.add(tag);
            setNote(`Approve "${p.kind === 'policy_accept' ? 'accept' : 'submit proof'}" in your Concordium Wallet (fee covered by QHands)…`);
            const postTx = async (path: string) => { try { return { status: 200, body: await api(path, undefined, { method: 'POST', body: {} }) }; } catch (e) { return e instanceof ApiError ? { status: e.status, body: e.body } : { status: 0, body: null }; } };
            // the page may have lost a transaction that already landed (reload, late wallet answer): look on chain before asking the wallet again
            const landed = await pickUpWalletTx(id, postTx);
            if (landed) { setNote(`Your transaction was already on chain; recorded: https://ccdexplorer.io/testnet/transaction/${landed}`); qc.invalidateQueries({ queryKey: ['task', id] }); continue; }
            try {
              const txHash = await withWalletTimeout(sendSponsoredWithWallet(creds.workerAccount, walletTx), 60_000);
              setNote('Sent from your wallet. Waiting for the contract to decide on chain…');
              await api(`/tasks/${id}/wallet-sent`, undefined, { method: 'POST', headers: { 'x-worker-key': creds.workerKey }, body: { actionId: p.actionId, txHash } });
              setNote(`The contract accepted your transaction: https://ccdexplorer.io/testnet/transaction/${txHash}`);
            } catch (e) {
              const msg = (e as Error)?.message ?? String(e);
              if (promptAlreadyOpen(msg)) { // an earlier wallet request is still open: finish it there; if it already landed, record it from the chain
                seen.current.delete(tag); walletHoldUntil.current = Date.now() + 15_000;
                const landedNow = await pickUpWalletTx(id, postTx, { tries: 3, waitMs: 4000 });
                setNote(landedNow ? `Your transaction is on chain and recorded: https://ccdexplorer.io/testnet/transaction/${landedNow}` : 'The Concordium Wallet already has a request open. Click the wallet icon, finish (approve or reject) the open prompt there, and this page continues by itself; no reload needed.');
                qc.invalidateQueries({ queryKey: ['task', id] }); continue;
              }
              if (e instanceof WalletTimeout) { // no popup: forget this attempt and ask again in 20 s (a late answer is picked up from the chain first)
                seen.current.delete(tag); walletHoldUntil.current = Date.now() + 20_000;
                setNote(`${msg}. Unlock the Concordium Wallet, select account ${creds.workerAccount.slice(0, 8)}…, and click the wallet icon once; I will ask it again in 20 s.`);
                continue;
              }
              const found = mayHaveLanded(msg) ? await pickUpWalletTx(id, postTx, { tries: 6, waitMs: 5000 }) : null;
              setNote(found ? `The wallet said "${msg}", but your transaction is on chain and is now recorded: https://ccdexplorer.io/testnet/transaction/${found}` : `Wallet step not completed: ${msg}. Reload the page to try again.`);
            }
            qc.invalidateQueries({ queryKey: ['task', id] }); continue;
          }
          if (p.kind.startsWith('policy_')) { // a contract call from your account needs the Concordium Wallet and the service's sponsored transaction
            setNote(walletTx ? 'Install or unlock the Concordium Wallet extension to send this call from your account, then reload the page.' : 'The service did not return a sponsored transaction for this call. Reload the page to ask again.');
            continue;
          }
          await api(`/tasks/${id}/signatures`, undefined, { method: 'POST', headers: { 'x-worker-key': creds.workerKey }, body: { role: 'worker', actionId: p.actionId, signature: signDigest(p.digest, key.secret), ...((p as Pending & { signatureB?: string }).signatureB && keyB ? { signatureB: signDigest(p.digest, keyB.secret) } : {}) } });
          seen.current.add(tag); qc.invalidateQueries({ queryKey: ['task', id] });
        }
      } catch { /* the next tick retries; hard errors surface in the task status */ } finally { busySign.current = false; }
    };
    void tick(); const h = setInterval(tick, 2500); return () => clearInterval(h);
  }, [t?.status, t?.escrowAccount, !!creds, refusal]); // eslint-disable-line react-hooks/exhaustive-deps

  const escrow = useQuery({ queryKey: ['escrow', id], enabled: !!t?.txs.fund, retry: 0, refetchInterval: 15_000, queryFn: () => api(`/tasks/${id}/escrow`, z.object({ account: z.string().nullable(), eudemo: z.string(), ccd: z.string(), readAt: z.string() }).passthrough()) });
  const cap = useQuery({ queryKey: ['capture-info', id], enabled: !!creds, retry: 0, refetchInterval: 4000, queryFn: () => api(`/tasks/${id}/capture-info`, undefined) as Promise<any> });
  const handOver = useMutation({
    mutationFn: async () => {
      const c = cap.data; if (!c?.phoneSession || !c.acceptTx || !creds) throw new Error('No phone session or no accept transaction yet.');
      const key = loadOrCreateWorkerKey(id, localStorage, true);
      const digest = captureDigest(id, c.acceptTx.hash, c.sessionId); // recomputed here, never taken from the server
      return api(`/tasks/${id}/capture-grant`, undefined, { method: 'POST', headers: { 'x-worker-key': creds.workerKey }, body: { signature: signDigest(digest, key.secret) } });
    },
    onSuccess: () => cap.refetch(),
  });
  const [shot, setShot] = useState<Captured | null>(null);
  const submit = useMutation({
    mutationFn: async () => {
      if (!shot || !t || !creds) throw new Error('Nothing to send.');
      const k = await api(`/tasks/${id}/seal-key`, z.object({ agentKemPublicKey: z.string() }));
      const sealed = sealPhoto(shot.bytes, k.agentKemPublicKey, id); // sealed here, in the browser, before anything is uploaded
      sealedHash.current = sealed.plaintextSha256;
      return api(`/tasks/${id}/proof`, undefined, { method: 'POST', headers: { 'x-worker-key': creds.workerKey }, body: { sealed, meta: { nonceWord: creds.nonceWord, capturedAt: shot.capturedAt, lat: shot.lat, lon: shot.lon, dwellSeconds: shot.dwellSeconds } } });
    },
    onSuccess: () => { setShot(null); qc.invalidateQueries({ queryKey: ['task', id] }); },
  });

  if (q.isLoading) return <div className="mx-auto max-w-md space-y-3"><Sk className="h-8 w-2/3" /><Sk className="h-24 w-full" /><Sk className="h-48 w-full" /></div>;
  if (q.isError || !t) return <div className="mx-auto max-w-md"><ErrorBox>{plain(q.error)}</ErrorBox><Link to="/w" className={`${linkBtn('quiet')} mt-3`}>Back to tasks</Link></div>;
  const act = nextAction(t.status);
  const mine = !!creds && creds.workerAccount === t.worker;
  const locked = ['escrow_funded', 'proof_submitted', 'approved', 'released'].includes(t.status);
  // a released or refunded task is over: no journey stepper, no wallet step, no warning; just where it ended and the proof
  const closed = t.status === 'released' || t.status === 'refunded';

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link to="/w" className="inline-flex min-h-11 items-center text-[15px] font-semibold underline">← All tasks</Link>
      {!closed && <WorkJourney hideNext />}
      <div>
        <h1 className="headline text-[32px] sm:text-[44px]" title={t.question}>{publicTitle(t.question)}</h1>
        <p className="mt-1 text-sm text-muted"><span className="num">{eudemo(t.wageMicro)}</span> EUDemo (test token) · {t.status === 'posted' ? timeLeft(t.deadline) : t.status} · within <span className="num">{t.radiusM}</span> m of {t.place.label || 'the place'} · agent #{t.agentToken}</p>
        <Btn tone="quiet" className="mt-2" onClick={() => setSheet(true)}>Who's behind this agent</Btn>
      </div>
      {closed && (
        <Card>
          <p className="flex flex-wrap items-center gap-3" data-testid="closed-status"><Link to={`/proof/${t.id}`} className="font-semibold underline decoration-signal underline-offset-4">{t.status === 'released' ? 'Released' : 'Refunded'} · see proof</Link></p>
          <p className="mt-2 text-sm text-muted">{t.status === 'released' ? <>{eudemo(t.wageMicro)} EUDemo went to the worker{mine ? ' (you): it is in your account, 0 CCD held, fee sponsored' : ''}.</> : <>No proof came by the deadline, so the wage went back to the account that funded the escrow.</>}</p>
          <p className="mt-2 flex flex-wrap gap-3 text-sm">{t.txs.release && <TxLink hash={t.txs.release.hash} label="release tx" />}{t.txs.refund && <TxLink hash={t.txs.refund.hash} label="refund tx" />}{t.txs.anchor && <TxLink hash={t.txs.anchor.hash} label="proof anchor" />}</p>
        </Card>
      )}
      <div className={closed ? 'pb-20 sm:pb-0' : ''} data-testid="map-wrap"><Suspense fallback={<Sk className="h-64 w-full sm:h-[420px]" />}><MapView center={t.place} pins={[{ id: t.id, lat: t.place.lat, lon: t.place.lon, label: eudemo(t.wageMicro), selected: true, radiusM: t.radiusM }]} onPick={noop} /></Suspense></div>

      {t.status === 'posted' && (
        <Card>
          <p className="text-sm text-muted">{t.custody?.version === 3 ? <>Accepting creates a 4-key escrow of your two keys (made and kept in this browser; only their public halves are sent) and the two verifier services; all 4 must sign and the hirer holds no key. You pre-sign, with both of your keys, the one refund that can be made without you: the whole wage back to the hirer. Then the agent locks the wage.</> : t.custody?.version === 2 ? <>Accepting creates a 5-key escrow (4 signatures move it) with two keys made and kept in this browser; only their public halves are sent. You pre-sign the one refund the team may make without you: the whole wage back to the hirer. Then the agent locks the wage.</> : <>Accepting creates a 4-key escrow with your key, then the agent locks the wage in it.</>} You can leave only after the wage is locked.</p>
          {!account ? <p className="mt-3"><Link className={linkBtn('ink')} to="/w/me">Set your payout account first</Link></p>
            : <><p className="mt-2 text-sm">Paid to <a className="hash underline" href={EXPLORER_ACCOUNT(account)} target="_blank" rel="noreferrer">{short(account, 8, 6)} ↗</a></p>
              <Btn tone="primary" className="mt-3 w-full" busy={accept.isPending} onClick={() => accept.mutate()}>Accept this task</Btn></>}
          {accept.isError && <div className="mt-3"><ErrorBox>{plain(accept.error)}{accept.error instanceof ApiError && accept.error.body.error === 'worker_not_verified' ? ' Verify with Concordium Verify & Access on your worker page (/w/me) first, or use the TEAM DEMO worker account for the no-wallet demo.' : ''}</ErrorBox></div>}
        </Card>
      )}
      {t.status !== 'posted' && !mine && !closed && <ErrorBox>This task was accepted on another device or browser, so this browser has no key for it.</ErrorBox>}

      {mine && !closed && (
        <Card>
          {locked && (
            <div className="mb-5 rounded-xl border border-line bg-raise p-4" data-testid="wage-chip">
              <div className="flex flex-wrap items-center gap-3"><Flap acc value={eudemo(t.wageMicro)} className="text-[36px]" label={`${eudemo(t.wageMicro)} EUDemo`} /><span className="num font-semibold">EUDemo</span><Tag kind="pass">wage locked</Tag>{t.txs.fund && <TxLink hash={t.txs.fund.hash} label="funding tx" />}</div>
              {t.escrowAccount && <p className="mt-1 text-[13px] text-muted">Escrow <a className="hash underline" href={EXPLORER_ACCOUNT(t.escrowAccount)} target="_blank" rel="noreferrer">{short(t.escrowAccount, 8, 6)} ↗</a>: {t.custody?.version === 3 ? '4 keys, all 4 needed; you hold 2, the hirer holds none' : t.custody?.version === 2 ? '5 keys, 4 needed; you hold 2' : '4 keys, 3 needed'}.</p>}
              <p className="mt-1 text-[13px]">Escrow EUDemo balance now: {escrow.data ? <><strong className="num">{escrow.data.eudemo}</strong> <Source /> <span className="text-muted">(includes a 100 EUDemo testnet faucet credit)</span></> : escrow.isLoading ? 'reading…' : 'unavailable'}</p>
            </div>
          )}
          <TaskState task={t} />
          {note && <p className="mt-2 text-[13px] text-muted">{note}</p>}
          {refusal && <div className="mt-3"><ErrorBox>{refusal}</ErrorBox></div>}
          {t.status === 'escrow_funded' && creds && cap.data?.phoneSession && (
            <div className="mt-4 rounded-xl border border-signal p-4" data-testid="phone-handover">
              <h3 className="font-semibold">Photo on the phone</h3>
              <p className="mt-1 text-sm text-muted">This task was placed at a phone's location. Instead of using this browser's camera, sign a hand-over: your task key signs the task, your accept transaction {cap.data.acceptTx ? <Mono>{short(cap.data.acceptTx.hash, 8, 6)}</Mono> : '(pending)'} and the phone session. That signature opens a one-time capture link on the phone.</p>
              {cap.data.handOver ? <p className="mt-2 text-sm text-ok-text" role="status">Hand-over signed. The phone can take the photo now (once).</p>
                : <Btn tone="primary" className="mt-3" busy={handOver.isPending} disabled={!cap.data.acceptTx} onClick={() => handOver.mutate()}>Hand the photo step to the phone</Btn>}
              {handOver.isError && <div className="mt-2"><ErrorBox>{plain(handOver.error)}</ErrorBox></div>}
            </div>
          )}
          {t.status === 'escrow_funded' && creds && !cap.data?.phoneSession && (
            <div className="mt-4 border-t border-line pt-4">
              {!shot ? <Capture taskId={t.id} nonceWord={creds.nonceWord} place={t.place} radiusM={t.radiusM} onCaptured={setShot} /> : (
                <div className="space-y-3">
                  <img src={shot.previewUrl} alt="Captured proof, not yet sent" className="w-full rounded-xl" />
                  <p className="text-[13px] text-muted">Sealed in this browser to the agent's key before it is uploaded. Only hashes will be public.</p>
                  <div className="flex gap-3"><Btn tone="primary" busy={submit.isPending} onClick={() => submit.mutate()}>Seal and send</Btn><Btn tone="quiet" onClick={() => setShot(null)}>Retake</Btn></div>
                </div>
              )}
              {submit.isError && <div className="mt-3"><ErrorBox><strong>Refused before the chain:</strong> {plain(submit.error)}{submit.error instanceof ApiError && submit.error.body.error ? <> <Mono>({String(submit.error.body.error)})</Mono></> : ''}</ErrorBox></div>}
            </div>
          )}
          {t.proof && <p className="mt-3 text-[13px] text-muted">Sealed proof hashes: <Mono>{short(t.proof.plaintextSha256, 10, 6)}</Mono> / <Mono>{short(t.proof.ciphertextSha256, 10, 6)}</Mono></p>}
          {t.status === 'released' && (
            <div className="mt-4 space-y-2 border-t border-line pt-4">
              <div className="mx-auto w-full max-w-[400px]"><Knot keyRoles={null} custody={t.custody?.version === 1 || t.custody?.version === 2 || t.custody?.version === 3 ? t.custody.version : undefined} signerIdx={null} state="released" releaseTx={t.txs.release?.hash} legend={false} /></div>
              <p className="font-semibold text-ok-text">Paid: {eudemo(t.wageMicro)} EUDemo is in your account. You held 0 CCD; the fee was sponsored.</p>
              <p className="flex flex-wrap gap-3">{t.txs.release && <TxLink hash={t.txs.release.hash} label="release tx" />}{t.txs.anchor && <TxLink hash={t.txs.anchor.hash} label="proof anchor" />}</p>
              <Link to={`/proof/${t.id}`} className={linkBtn('quiet')}>Open the public proof</Link>
            </div>
          )}
          {act.kind === 'stop' && <p className="mt-3 text-sm text-bad-text">{act.text}</p>}
        </Card>
      )}
      {sheet && <WhoBehindSheet who={who.data} loading={who.isLoading} error={who.isError ? plain(who.error) : undefined} proofs={proofs.data} proofsLoading={proofs.isLoading} onClose={() => setSheet(false)} />}
    </div>
  );
}
