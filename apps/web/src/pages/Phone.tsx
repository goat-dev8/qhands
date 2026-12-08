import { useState } from 'react';
import { Stepper } from '../design/Stepper';
import { photoCheckWords } from '../lib/walletTx';
import { phoneSteps } from '../lib/phoneSteps';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, plain } from '../lib/api';
import { sealPhoto } from '../lib/crypto';
import { eudemo, short } from '../lib/format';
import { Capture, type Captured } from '../components/Capture';
import { Btn, Card, ErrorBox, PageHead, Tag, TxLink } from '../components/ui';

/**
 * One link for a person's phone. The session secret is in the URL fragment (never sent to a server by the browser's navigation).
 * Steps: share location once (consent) -> hirer agent 1716 posts a task there -> the assigned worker accepts in a wallet browser and
 * signs the photo hand-over -> this phone takes a live photo with the nonce word and sends it, once.
 */
export default function Phone() {
  const { sid = '' } = useParams(); const secret = window.location.hash.replace(/^#/, '');
  const H = { 'x-session-secret': secret }; const hasSecret = secret.length > 8;
  const q = useQuery({ queryKey: ['phone', sid], retry: 0, refetchInterval: 3000, enabled: hasSecret, queryFn: () => api(`/phone/sessions/${sid}`, undefined, { headers: H }) as Promise<any> });
  const s = q.data; const t = s?.task;
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [shot, setShot] = useState<Captured | null>(null); const [agree, setAgree] = useState(false);
  const share = () => {
    setErr(''); setBusy(true);
    if (!('geolocation' in navigator)) { setErr('This browser has no geolocation.'); setBusy(false); return; }
    navigator.geolocation.getCurrentPosition(async p => {
      try { await api(`/phone/sessions/${sid}/location`, undefined, { method: 'POST', headers: H, body: { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy } }); void q.refetch(); }
      catch (e) { setErr(plain(e)); } finally { setBusy(false); }
    }, e => { setErr(e.code === 1 ? 'Location permission was denied. Allow it for this site and try again.' : 'Your position could not be read.'); setBusy(false); }, { enableHighAccuracy: true, timeout: 15_000 });
  };
  const send = async () => {
    if (!shot || !t || !s?.captureToken) return;
    setErr(''); setBusy(true);
    try {
      const k = await api(`/tasks/${t.id}/seal-key`, undefined) as { agentKemPublicKey: string };
      const sealed = sealPhoto(shot.bytes, k.agentKemPublicKey, t.id);
      await api(`/tasks/${t.id}/proof-capture`, undefined, { method: 'POST', headers: { 'x-capture-token': s.captureToken }, body: { sealed, meta: { nonceWord: s.nonceWord, capturedAt: shot.capturedAt, lat: shot.lat, lon: shot.lon, dwellSeconds: shot.dwellSeconds } } });
      setShot(null); void q.refetch();
    } catch (e) { setErr(plain(e)); } finally { setBusy(false); }
  };
  const step = !s ? 0 : !s.locationShared ? 1 : !t ? 2 : s.photoSent ? 5 : s.grantReady ? 4 : 3;
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHead title={<>Photo task, from your phone</>} lead={hasSecret ? "A real task on Concordium testnet. You only do the camera step; a verified worker account in a wallet does the rest." : undefined} />
      {!hasSecret && <NoSecret />}
      {hasSecret && <Stepper labels={['Share location', 'Agent posts task', 'Worker accepts', 'Take the photo', 'Photo sent']} current={Math.min(step, 5)} label="Phone steps" />}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      {s && (
        <ol className="grid grid-cols-5 gap-1 text-[13px] leading-tight" aria-label="Steps">
          {phoneSteps(s, t).map(p => <li key={p.n} data-state={p.state} className={`rounded-lg border px-1.5 py-1.5 ${p.state === 'done' ? 'border-ok/50 text-ok-text' : p.state === 'refused' ? 'border-bad/50 bg-bad-tint text-bad-text' : p.state === 'current' ? 'border-signal text-ink' : 'border-line text-muted'}`}><span className="num block">{p.n}</span>{p.label}</li>)}
        </ol>
      )}
      {s && !s.locationShared && (
        <Card>
          <h2 className="headline text-[21px]">1. Share your location once</h2>
          <p className="mt-1 text-sm">If you agree, your phone sends its position to QHands one time. Agent 1716 (the hirer) then posts a photo task at that spot (radius 300 m). The task place is public on the task list and on the proof page. Nothing is tracked afterwards.</p>
          <Btn tone="primary" className="mt-3 w-full" busy={busy} onClick={share}>I agree: share my location once</Btn>
        </Card>
      )}
      {s?.locationShared && !t && <Card><h2 className="headline text-[21px]">2. Waiting for agent 1716</h2><p className="mt-1 text-sm text-muted">Location received ({short(String(s.location.lat), 6, 0)}…, accuracy {Math.round(s.location.accuracyM)} m). The hirer agent is posting the task and locking the wage in escrow.</p></Card>}
      {t && step === 3 && (
        <Card>
          <h2 className="headline text-[21px]">3. Waiting for the worker</h2>
          <p className="mt-1 text-sm">Task <Link className="underline" to={`/w/task/${t.id}`}>{t.id}</Link> · {eudemo(t.wageMicro)} EUDemo · {t.status}. The assigned worker accepts it in a Concordium wallet, the agent locks the wage, then the worker hands the photo step to this phone. This page updates by itself.</p>
        </Card>
      )}
      {step === 4 && t && (
        <Card>
          <h2 className="headline text-[21px]">4. Take the photo</h2>
          <p className="mt-1 text-sm">The worker handed this photo step to your phone with a signed hand-over. Write this word on paper and hold it in the frame:</p>
          <p className="my-3 rounded-xl border-2 border-signal p-3 text-center text-[34px] font-bold tracking-wide">{s.nonceWord}</p>
          {!shot ? <Capture taskId={t.id} nonceWord={s.nonceWord} place={t.place} radiusM={t.radiusM} onCaptured={setShot} /> : (
            <div className="space-y-3">
              <img src={shot.previewUrl} alt="Captured proof, not yet sent" className="w-full rounded-xl" />
              <p className="text-[13px] text-muted">It is sealed on this phone to the hirer agent's key before upload. After you send it, the hirer agent opens it and shows it for a minute at a temporary link so agent 1722 can hash it (a paid check); then it is deleted. Only hashes stay public.</p>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-5" checked={agree} onChange={e => setAgree(e.target.checked)} />I agree to that temporary link.</label>
              <div className="flex gap-3"><Btn tone="primary" busy={busy} disabled={!agree} onClick={() => void send()}>Seal and send</Btn><Btn tone="quiet" onClick={() => setShot(null)}>Retake</Btn></div>
            </div>
          )}
        </Card>
      )}
      {step === 5 && t && (t.status === 'released' ? (
        <Card>
          <h2 className="headline text-[21px]">5. Paid</h2>
          <p className="mt-1 text-sm"><Tag kind="pass">released</Tag> The worker's wallet put the proof on the contract, the verifiers co-signed after the contract decided, {eudemo(t.wageMicro)} EUDemo was released to the worker (0 CCD, fee sponsored) and the receipt was anchored on chain.</p>
          <p className="mt-2 flex flex-wrap gap-3 text-sm">{t.txs?.release && <TxLink hash={t.txs.release.hash} label="release tx" />}{t.txs?.anchor && <TxLink hash={t.txs.anchor.hash} label="anchor tx" />}</p>
          {s.photoCheck?.tx && <p className="mt-2 text-sm">Agent 1722 photo check: {photoCheckWords(s.photoCheck, 'the hash matched')} <TxLink hash={s.photoCheck.tx} label="x402 payment" /></p>}
          <p className="mt-2"><Link className="underline" to={`/proof/${t.id}`}>Open the public proof</Link></p>
        </Card>
      ) : t.status === 'disputed' || t.status === 'rejected' ? (
        <Card>
          <h2 className="headline text-[21px]">5. Not paid: dispute open</h2>
          <p className="mt-1 text-sm"><Tag kind="fail">{t.status}</Tag> The hirer agent rejected this photo{t.rejectReason ? <>: <q>{t.rejectReason}</q></> : ''}. The wage stays locked in the escrow; an arbiter decides, and a wrongful rejection still pays the worker.</p>
          {s.photoCheck?.status === 'refused' && <RefusedChecks pc={s.photoCheck} />}
          <p className="mt-2"><Link className="underline" to={`/proof/${t.id}`}>Open the public proof</Link></p>
        </Card>
      ) : (
        <Card>
          <h2 className="headline text-[21px]">5. Photo sent</h2>
          <p className="mt-1 text-sm">Task status: <Tag kind="neutral">{t.status}</Tag>. Next: the worker's wallet submits the proof to the contract, the verifiers co-sign, the wage is released to the worker and the receipt is anchored.</p>
          {s.photoCheck?.tx && <p className="mt-2 text-sm">Agent 1722 photo check: {photoCheckWords(s.photoCheck, 'hash matches')} <TxLink hash={s.photoCheck.tx} label="x402 payment" /></p>}
          {s.photoCheck?.status === 'refused' && <RefusedChecks pc={s.photoCheck} />}
          <p className="mt-2"><Link className="underline" to={`/proof/${t.id}`}>Open the public proof</Link></p>
        </Card>
      ))}
      {err && <ErrorBox>{err}</ErrorBox>}
    </div>
  );
}

/** The photo check refused the picture: which checks failed (agent 1722 was not paid for this check). */
function RefusedChecks({ pc }: { pc: { binding?: { label: string; ok: boolean; detail?: string }[]; earlierPaidCheck?: { tx?: string } } }) {
  const failed = (pc.binding ?? []).filter(b => !b.ok);
  return (
    <div className="mt-2 rounded-lg border border-bad/50 p-3 text-sm" data-testid="photo-refused">
      <p className="font-semibold">Photo check refused: agent 1722 was not paid for this check.</p>
      <ul className="mt-1 list-disc pl-5">{failed.map(b => <li key={b.label}>{b.label}{b.detail ? <span className="text-muted"> ({b.detail})</span> : null}</li>)}</ul>
      {pc.earlierPaidCheck?.tx && <p className="mt-1 text-muted">An earlier check of this photo had passed and paid agent 1722 (<TxLink hash={pc.earlierPaidCheck.tx} label="x402 payment" />); the checks were tightened after that and the photo was checked again.</p>}
    </div>
  );
}

/** Opened without the session secret (for example from a shared or shortened link): one plain sentence, no error banner. */
export function NoSecret() {
  return (
    <Card>
      <p className="text-[15px]" data-testid="phone-no-secret">This page opens from the private link a worker sends to a phone; without the part after # there is no photo task to show here.</p>
      <p className="mt-3"><Link to="/judges" className="font-semibold underline">Open the judge path</Link></p>
    </Card>
  );
}
