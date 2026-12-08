import { useDemoStatus } from '../lib/live';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, plain, ApiError } from '../lib/api';
import { DemoStatusSchema, JobSchema, type Job } from '../lib/types';
import { z } from 'zod';
import { ms, short } from '../lib/format';
import { Btn, ErrorBox, Flap, Mono, PageHead, Sk, Source, Tag, TeamDemo, linkBtn } from '../components/ui';
import { Stepper } from '../design/Stepper';
import { HIRE_STEPS, hireCurrentFromJob } from '../design/journeys';
import { Knot } from '../design/Knot';
import { knotFactsFromProof } from '../design/live';
import { Fold } from '../design/blocks';
import { WatchReplay } from '../components/WatchReplay';
import type { Role } from '../design/knotModel';
import { useProofFields } from '../lib/proofFields';
import { StepTimeline } from '../components/StepTimeline';
import { EXPLORER_ACCOUNT } from '../lib/format';
import { AgentHireTrack } from '../components/AgentHireTrack';
import { PolicyTxs } from '../components/PolicyTxs';

const JOB_KEY = 'hands.try.job';
/** The run logs 11 actions (transactions and chain reads); the person watching follows the 5 hire steps. */
const ACTIONS = 11;
const JobEnvelope = z.object({ job: JobSchema });

export default function Try() {
  const qc = useQueryClient();
  const status = useDemoStatus();
  const [jobId, setJobId] = useState<string | null>(() => { try { return sessionStorage.getItem(JOB_KEY); } catch { return null; } });
  const [startError, setStartError] = useState<string | null>(null);
  const job = useQuery({
    queryKey: ['job', jobId], enabled: !!jobId, retry: 0,
    queryFn: () => api(`/demo/run/${jobId}`, JobEnvelope).then(r => r.job),
    refetchInterval: q => (q.state.data?.state === 'running' || !q.state.data ? 800 : false),
  });
  const start = useMutation({
    mutationFn: () => api('/demo/run', z.object({ jobId: z.string() }).passthrough(), { method: 'POST' }),
    onMutate: () => setStartError(null),
    onSuccess: r => { setJobId(r.jobId); try { sessionStorage.setItem(JOB_KEY, r.jobId); } catch { /* ok */ } qc.invalidateQueries({ queryKey: ['demo-status'] }); },
    onError: e => {
      if (e instanceof ApiError && e.status === 409 && typeof e.body.jobId === 'string') { setJobId(e.body.jobId); return; }
      setStartError(plain(e));
    },
  });
  const j: Job | undefined = job.data;
  useEffect(() => { if (j && j.state !== 'running') qc.invalidateQueries({ queryKey: ['demo-status'] }); }, [j?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = status.data?.limit.leftToday;
  const running = j?.state === 'running' || start.isPending;
  const elapsed = useElapsed(j);
  const kitHref = useKit(j);

  const doneKeys = new Set(j?.steps.filter(s => s.status === 'done').map(s => s.key) ?? []);
  const pf = useProofFields(j?.taskId, running);
  const signers: number[] | undefined = pf.proof?.chain?.releaseSignerSet?.senderKeyIndexes ?? pf.proof?.signerSets?.release;
  // escrow shape: custody v3 releases with keys 0,1,2,3 of 4 (no hirer key); v2 with keys 1,2,3,4 of 5; v1 with keys 1,2,3 of 4. A new run (no signers yet) is v3 unless the API says otherwise.
  const keyTotal = signers ? (signers.includes(4) ? 5 : 4) : pf.proof?.escrow?.custodyVersion === 2 ? 5 : 4;
  const stepsDone = j ? j.steps.filter(s => s.status === 'done').length : 0;
  const secs = j ? (j.state === 'running' ? elapsed : j.elapsedMs ?? 0) / 1000 : 0;

  const hc = hireCurrentFromJob(j?.steps);
  const tiedRoles: Role[] = !j ? [] : signers ? [] : [...(doneKeys.has("accept") ? ["worker", "workerB"] as Role[] : []), ...(doneKeys.has("release") ? ["verifierA", "verifierB"] as Role[] : [])];
  const knotState = doneKeys.has("release") ? "released" : "waiting";
  return (
    <div className="space-y-8">
      <PageHead title="Watch a hire." lead="One click runs the whole loop on Concordium testnet. No wallet." aside={<><TeamDemo /><Tag kind="testnet">testnet</Tag><Source title="Read from the API just now" /></>} />
      <div className="rounded-3xl border border-line bg-card p-5 sm:p-7"><Stepper labels={HIRE_STEPS} current={hc} label="Hire journey" pending={running} /></div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-10">
        <section aria-label="The knot for this run" className="rounded-3xl border border-line bg-card p-5 sm:p-7">
          <Knot {...(pf.proof ? knotFactsFromProof(pf.proof) : { custody: 3 as const })} tied={signers ? undefined : tiedRoles} state={knotState} releaseTx={pf.proof?.txs?.release?.hash} replay={j?.id ? j.id.length : 0} caption="The cords tie as the steps land." />
        </section>
        <div className="order-first space-y-5 lg:order-none">
          <div className="rounded-3xl border border-line bg-card p-5 sm:p-7">
            <p className="font-display text-[24px] font-bold leading-tight">{j?.state === "done" ? "Wage paid, proof anchored." : running ? "Running on testnet…" : "Ready when you are."}</p>
            <p className="mt-1 text-[15.5px] text-muted">{j?.state === "done" ? "Open the public proof and recheck it in your browser." : "An agent hires a human, the wage locks, a sealed photo is approved, four keys release."}</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {j?.state === "done" && j.taskId ? <Link to={`/proof/${j.taskId}`} className={linkBtn("primary")}>Open the public proof <span className="arr" aria-hidden>→</span></Link> : null}
              <Btn tone={j?.state === "done" ? "quiet" : "primary"} busy={running} disabled={left === 0 || status.isError} onClick={() => start.mutate()}>{running ? "Running on testnet…" : j ? "Run it again" : "Run the full loop"}</Btn>
              {kitHref && <Link to={kitHref} className="text-[15px] font-semibold underline decoration-line underline-offset-4">Open the owner console with this run’s key</Link>}
            </div>
            {left === 0 && <p role="alert" className="mt-3 text-[14.5px] text-bad-text">The daily limit is used up (resets 00:00 UTC). See the recorded runs on <Link className="underline" to="/judges">/judges</Link>.</p>}
            {startError && <div className="mt-3"><ErrorBox>{startError}</ErrorBox></div>}
            {status.isError && <div className="mt-3"><ErrorBox>{plain(status.error)} Try the live checks on /attack instead.</ErrorBox></div>}
            {j?.state === "failed" && <div className="mt-3"><ErrorBox>The run stopped: {j.error}. The logged actions show how far it got; every transaction that did happen is linked.</ErrorBox></div>}
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-5">
            <div><Flap acc value={`${stepsDone}/${j?.steps.length ?? ACTIONS}`} className="text-[30px] sm:text-[38px]" label={`${stepsDone} of ${j?.steps.length ?? ACTIONS} actions logged`} /><p className="mt-2 text-[14.5px] text-muted">actions logged</p></div>
            <div><Flap value={`${secs.toFixed(1)}s`} className="text-[30px] sm:text-[38px]" label={`${secs.toFixed(1)} seconds`} /><p className="mt-2 text-[14.5px] text-muted">{j?.state === "done" ? "hire to anchored proof" : "elapsed"}</p></div>
            <div><Flap value={`${signers?.length ?? 0}/${keyTotal}`} className="text-[30px] sm:text-[38px]" label={`${signers?.length ?? 0} of ${keyTotal} keys signed the release`} /><p className="mt-2 text-[14.5px] text-muted">keys signed the release</p></div>
            <div data-testid="left-today">{left !== undefined ? <><Flap value={left} className="text-[30px] sm:text-[38px]" label={`${left} runs left`} /><p className="mt-2 text-[14.5px] text-muted">of {status.data!.limit.perDay} runs left today</p></> : <><Sk className="h-10 w-24" /><p className="mt-2 text-[14.5px] text-muted">runs left today</p></>}</div>
            <p className="col-span-2 text-[14px] text-muted" data-testid="step-model">{HIRE_STEPS.length} steps to watch. Behind them the run logs {ACTIONS} actions, transactions and chain reads, each listed below.</p>
          </div>
        </div>
      </div>
      <div className="space-y-3">
        {jobId && <Fold title={<>All {j?.steps.length ?? ACTIONS} logged actions, with their transactions {j && <span className="num ml-2 text-[14px] font-normal text-muted">run {j.id}</span>}</>} defaultOpen={running}>
          {!j && !job.isError && <div className="space-y-3">{Array.from({ length: 10 }, (_, i) => <Sk key={i} className="h-6 w-full" />)}</div>}
          {job.isError && <ErrorBox>{plain(job.error)}</ErrorBox>}
          {j && <StepTimeline steps={j.steps} />}
        </Fold>}
        {j?.taskId && pf.proof?.policy && <PolicyTxs policy={pf.proof.policy} title="The contract’s decision on this run" />}
        <Fold title="Who runs this demo">
          {status.data ? <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt>Agent</dt><dd>token <Mono>#{status.data.team.agentToken}</Mono> paying from <a className="hash underline" href={EXPLORER_ACCOUNT(status.data.team.agentAccount)} target="_blank" rel="noreferrer">{short(status.data.team.agentAccount, 8, 6)} ↗</a></dd>
            <dt>Worker</dt><dd><a className="hash underline" href={EXPLORER_ACCOUNT(status.data.team.workerAccount)} target="_blank" rel="noreferrer">{short(status.data.team.workerAccount, 8, 6)} ↗</a>, 0 CCD, fees sponsored</dd>
            <dt>Wage</dt><dd><span className="num">1.0</span> EUDemo, a test token</dd>
          </dl> : <Sk className="h-16 w-full" />}
          <p>Both are <TeamDemo /> accounts run by the team, not yours.</p>
        </Fold>
        <Fold title="Replay the newest released task"><WatchReplay /></Fold>
        {status.data && status.data.recent.length > 0 && <Fold title="Recent hire-a-human runs"><ul className="divide-y divide-line">{status.data.recent.map(r => <li key={r.jobId} className="flex flex-wrap items-center gap-2 py-2.5"><Tag kind={r.state === "done" ? "pass" : "fail"}>{r.state}</Tag><Mono>{r.jobId}</Mono>{r.taskId && <Link className="underline" to={`/proof/${r.taskId}`}>proof</Link>}<span>{new Date(r.startedAt).toLocaleString()} {r.elapsedMs ? `(${ms(r.elapsedMs)})` : ""}</span></li>)}</ul></Fold>}
        <Fold title="Agent hires agent (x402)"><AgentHireTrack /></Fold>
      </div>
    </div>
  );
}

function useElapsed(j?: Job) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (j?.state !== 'running') return; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [j?.state]);
  return j ? now - Date.parse(j.startedAt) : 0;
}
/** Hands the run's demo owner key to the console through sessionStorage (this tab only). */
function useKit(j?: Job): string | null {
  const done = useRef(false);
  useEffect(() => { if (j?.state === 'done' && j.ownerKit && !done.current) { done.current = true; try { sessionStorage.setItem('hands.kit.' + j.ownerKit.agentToken, JSON.stringify(j.ownerKit)); } catch { /* ok */ } } }, [j]);
  return j?.state === 'done' && j.ownerKit ? `/agents/${j.ownerKit.agentToken}?kit=session` : null;
}
