import { useDemoStatus } from '../lib/live';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, plain, ApiError } from '../lib/api';
import { DemoStatusSchema, JobSchema, type Job } from '../lib/types';
import { z } from 'zod';
import { ms, short } from '../lib/format';
import { Btn, Card, ErrorBox, Flap, Mono, PageHead, SectionTitle, Sk, Source, StatRow, Tag, TeamDemo, linkBtn } from '../components/ui';
import { RingsArt, RingsFacts, type RingsStage } from '../components/QuorumRings';
import { useProofFields } from '../lib/proofFields';
import { StepTimeline } from '../components/StepTimeline';
import { EXPLORER_ACCOUNT } from '../lib/format';
import { AgentHireTrack } from '../components/AgentHireTrack';
import { PolicyTxs } from '../components/PolicyTxs';

const JOB_KEY = 'hands.try.job';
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
  const stage: RingsStage = doneKeys.has('anchor') ? 4 : doneKeys.has('release') ? 3 : doneKeys.has('approve') ? 2 : doneKeys.has('locked') ? 1 : 0;
  const pf = useProofFields(j?.taskId, running);
  const signers: number[] | undefined = pf.proof?.chain?.releaseSignerSet?.senderKeyIndexes ?? pf.proof?.signerSets?.release;
  // escrow shape: custody v2 runs release with keys 1,2,3,4 of 5; runs from before v2 used keys 1,2,3 of 4. A new run (no signers yet) is v2.
  const v3 = !signers || signers.includes(0); // custody v3 signs with keys 0,1,2,3 (4 keys, no hirer key); a new run with no signers yet is v3
  const keyTotal = !signers || signers.includes(4) ? 5 : 4;
  const stepsDone = j ? j.steps.filter(s => s.status === 'done').length : 0;
  const secs = j ? (j.state === 'running' ? elapsed : j.elapsedMs ?? 0) / 1000 : 0;

  return (
    <div>
      <PageHead title="Try it. No wallet." aside={<><TeamDemo /><Tag kind="testnet">testnet</Tag><Source title="Read from the API just now" /></>}
        lead={<>One click runs the full loop on Concordium <strong className="text-ink">testnet</strong>: an agent hires a human, the wage is locked, a sealed photo is approved, the wage lands, the signed proof is anchored. It uses labelled <TeamDemo /> accounts, not yours.</>} />

      <div className="mt-7"><StatRow n={4}>
        <div><Flap acc value={`${stepsDone}/${j?.steps.length ?? 10}`} className="text-[34px] sm:text-[44px]" label={`${stepsDone} of ${j?.steps.length ?? 10} steps done`} /><p className="mt-2 text-[14.5px] text-muted">steps done{j ? <>, run <span className="num">{j.id}</span></> : ''}</p></div>
        <div><Flap value={`${secs.toFixed(1)}s`} className="text-[34px] sm:text-[44px]" label={`${secs.toFixed(1)} seconds`} /><p className="mt-2 text-[14.5px] text-muted">{j?.state === 'done' ? 'hire to anchored proof' : 'elapsed'}</p></div>
        <div><Flap value={`${signers?.length ?? 0}/${keyTotal}`} className="text-[34px] sm:text-[44px]" label={`${signers?.length ?? 0} of ${keyTotal} keys signed the release`} /><p className="mt-2 text-[14.5px] text-muted">keys signed the release{signers ? <>: <span className="num">{signers.join(', ')}</span>, after the contract decided</> : ', none yet'}</p></div>
        <div data-testid="left-today">{left !== undefined ? <><Flap value={left} className="text-[34px] sm:text-[44px]" label={`${left} runs left`} /><p className="mt-2 text-[14.5px] text-muted">of {status.data!.limit.perDay} runs left today</p></> : <><Sk className="h-11 w-24" /><p className="mt-2 text-[14.5px] text-muted">runs left today</p></>}</div>
      </StatRow></div>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card className="!p-5 sm:!p-6 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="headline text-[30px] sm:text-[36px]">{stage === 4 ? 'The rings hold.' : stage >= 2 ? 'The contract decided.' : stage === 1 ? 'Wage locked. Gate closed.' : (keyTotal === 5 && !v3 ? 'Five keys, one wage.' : 'Four keys, one wage.')}</h2>
              <p className="mt-2 max-w-[48ch] text-[15.5px] text-muted">{stage === 4 ? `${v3 ? 'Four keys (both worker keys and both verifiers; the hirer has no key on this escrow)' : keyTotal === 5 ? 'Four keys (both worker keys and both verifiers)' : 'Three keys'} tied the wage after the decision; ${v3 ? 'no key, no pair and no three keys can move it' : 'the agent key alone or in any pair is refused'}; the hash is anchored on chain.` : `The contract records its decision on chain first. Only then can ${v3 || keyTotal === 5 ? 'both worker keys' : 'the worker'} and both verifiers tie the knot that moves the wage.`}</p></div>
            {pf.fields && <Tag kind="neutral">checked in your browser</Tag>}
          </div>
          <div className="mt-4 grid items-start gap-6 md:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-10">
            <div className="mx-auto w-full max-w-[440px]"><RingsArt v3={v3} v2={keyTotal === 5 && !v3} stage={stage} wageLabel={pf.fields?.wage?.split(' ')[0]} anchorLabel={pf.fields?.anchor ?? undefined} decidedLabel={pf.fields?.decided ?? undefined} /></div>
            <RingsFacts f={pf.fields ?? { task: j?.taskId, agent: status.data ? `#${status.data.team.agentToken}` : undefined, worker: status.data ? short(status.data.team.workerAccount, 8, 6) : undefined, wage: '1.0 EUDemo' }} />
          </div>
        </Card>

        <div className="contents">
          <Card className="self-start">
            {status.isLoading && <div className="space-y-2"><Sk className="h-5 w-64" /><Sk className="h-5 w-72" /></div>}
            {status.data && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[14.5px]">
                <dt className="text-muted">Agent</dt><dd>token <Mono>#{status.data.team.agentToken}</Mono> (Concordium registry) paying from <a className="hash underline" href={EXPLORER_ACCOUNT(status.data.team.agentAccount)} target="_blank" rel="noreferrer">{short(status.data.team.agentAccount, 8, 6)} ↗</a></dd>
                <dt className="text-muted">Worker</dt><dd><a className="hash underline" href={EXPLORER_ACCOUNT(status.data.team.workerAccount)} target="_blank" rel="noreferrer">{short(status.data.team.workerAccount, 8, 6)} ↗</a> holds 0 CCD; fees are sponsored</dd>
                <dt className="text-muted">Wage</dt><dd><span className="num">1.0</span> EUDemo (a test token, not money)</dd>
              </dl>
            )}
            {status.isError && <ErrorBox>{plain(status.error)} Try the live checks on /attack instead.</ErrorBox>}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Btn tone="primary" busy={running} disabled={left === 0 || status.isError} onClick={() => start.mutate()} className="min-w-56">
                {running ? 'Running on testnet…' : j ? 'Run it again' : 'Run the full loop'}
              </Btn>
            </div>
            {left === 0 && <p role="alert" className="mt-3 text-sm text-bad-text">The daily limit is used up (it resets at 00:00 UTC). Open the recorded run on <Link className="underline" to="/judges">/judges</Link>: its transactions are real.</p>}
            {startError && <div className="mt-3"><ErrorBox>{startError}</ErrorBox></div>}
          </Card>

          {jobId && (
            <Card className="self-start">
              <SectionTitle aside={j && <span className="num text-sm text-muted" aria-live="off">{j.state === 'running' ? `${ms(elapsed)} …` : `total ${ms(j.elapsedMs)}`}</span>}>Run {j ? <span className="hash text-base font-normal text-muted">{j.id}</span> : ''}</SectionTitle>
              {!j && !job.isError && <div className="space-y-3">{Array.from({ length: 10 }, (_, i) => <Sk key={i} className="h-6 w-full" />)}</div>}
              {job.isError && <ErrorBox>{plain(job.error)}</ErrorBox>}
              {j && <StepTimeline steps={j.steps} />}
              {j?.state === 'failed' && <div className="mt-3"><ErrorBox>The run stopped: {j.error}. Nothing is hidden: the steps above show how far it got, and every transaction that did happen is linked.</ErrorBox></div>}
              {j?.state === 'done' && (
                <div className="mt-4 space-y-3 border-t border-line pt-4">
                  <p className="flex items-center gap-2 font-semibold text-ok-text"><span aria-hidden>✓</span> Done: wage paid, proof anchored, replay all checks ok.</p>
                  <div className="flex flex-wrap gap-3">
                    <Link to={`/proof/${j.taskId}`} className={linkBtn('primary')}>Open the public proof page</Link>
                    {kitHref && <Link to={kitHref} className={linkBtn('quiet')}>Open the owner console with this run's key</Link>}
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
        {j?.taskId && pf.proof?.policy && <div className="lg:col-span-2"><PolicyTxs policy={pf.proof.policy} title="The contract's decision on this run" /></div>}
      </div>
      {status.data && status.data.recent.length > 0 && (
        <section className="mt-8" aria-label="Recent hire-a-human runs"><h2 className="headline mb-3 text-2xl">Recent hire-a-human runs</h2>
          <ul className="divide-y divide-line border-y border-line text-sm">{status.data.recent.map(r => <li key={r.jobId} className="flex flex-wrap items-center gap-2 py-2.5"><Tag kind={r.state === 'done' ? 'pass' : 'fail'}>{r.state}</Tag><Mono>{r.jobId}</Mono>{r.taskId && <Link className="underline" to={`/proof/${r.taskId}`}>proof</Link>}<span className="text-muted">{new Date(r.startedAt).toLocaleString()} {r.elapsedMs ? `(${ms(r.elapsedMs)})` : ''}</span></li>)}</ul></section>
      )}
      <AgentHireTrack />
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
