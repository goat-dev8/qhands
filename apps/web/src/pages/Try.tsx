import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, plain, ApiError } from '../lib/api';
import { DemoStatusSchema, JobSchema, type Job } from '../lib/types';
import { z } from 'zod';
import { ms, short } from '../lib/format';
import { Btn, Card, ErrorBox, Mono, SectionTitle, Sk, Source, Tag, TeamDemo, linkBtn } from '../components/ui';
import { StepTimeline } from '../components/StepTimeline';
import { EXPLORER_ACCOUNT } from '../lib/format';

const JOB_KEY = 'hands.try.job';
const JobEnvelope = z.object({ job: JobSchema });

export default function Try() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['demo-status'], queryFn: () => api('/demo/status', DemoStatusSchema), retry: 0, refetchInterval: 20_000 });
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

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-4xl font-bold sm:text-5xl">Try it. No wallet.</h1>
      <p className="mt-3 text-lg text-muted">One click runs the full loop on Concordium <strong>testnet</strong>: an agent hires a human, the wage is locked, a sealed photo is approved, the wage lands, a receipt is anchored. It uses labelled <TeamDemo /> accounts, not yours.</p>

      <Card className="mt-6">
        <div className="mb-3 flex flex-wrap items-center gap-2"><TeamDemo /><Tag kind="testnet">testnet</Tag><Source title="Read from the API just now" /></div>
        {status.isLoading && <div className="space-y-2"><Sk className="h-5 w-64" /><Sk className="h-5 w-72" /></div>}
        {status.data && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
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
          {left !== undefined && <span className="num text-sm text-muted" data-testid="left-today"><strong className="text-ink">{left}</strong> of {status.data!.limit.perDay} runs left today</span>}
        </div>
        {left === 0 && <p role="alert" className="mt-3 text-sm text-bad-text">The daily limit is used up (it resets at 00:00 UTC). Open the recorded run on <Link className="underline" to="/judges">/judges</Link>: its transactions are real.</p>}
        {startError && <div className="mt-3"><ErrorBox>{startError}</ErrorBox></div>}
      </Card>

      {jobId && (
        <Card className="mt-4">
          <SectionTitle aside={j && <span className="num text-sm text-muted" aria-live="off">{j.state === 'running' ? `${ms(elapsed)} …` : `total ${ms(j.elapsedMs)}`}</span>}>Run {j ? <span className="hash text-base text-muted">{j.id}</span> : ''}</SectionTitle>
          {!j && !job.isError && <div className="space-y-3">{Array.from({ length: 10 }, (_, i) => <Sk key={i} className="h-6 w-full" />)}</div>}
          {job.isError && <ErrorBox>{plain(job.error)}</ErrorBox>}
          {j && <StepTimeline steps={j.steps} />}
          {j?.state === 'failed' && <div className="mt-3"><ErrorBox>The run stopped: {j.error}. Nothing is hidden: the steps above show how far it got, and every transaction that did happen is linked.</ErrorBox></div>}
          {j?.state === 'done' && (
            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <p className="flex items-center gap-2 font-semibold text-ok-text"><span aria-hidden>✓</span> Done: wage paid, receipt anchored, replay all checks ok.</p>
              <div className="flex flex-wrap gap-3">
                <Link to={`/proof/${j.taskId}`} className={linkBtn('ink')}>Open the public proof page</Link>
                {kitHref && <Link to={kitHref} className={linkBtn('quiet')}>Open the owner console with this run's key</Link>}
              </div>
            </div>
          )}
        </Card>
      )}
      {status.data && status.data.recent.length > 0 && (
        <section className="mt-6" aria-label="Recent runs"><h2 className="mb-2 font-display text-lg font-bold">Recent runs on this server</h2>
          <ul className="space-y-1 text-sm">{status.data.recent.map(r => <li key={r.jobId} className="flex flex-wrap items-center gap-2"><Tag kind={r.state === 'done' ? 'pass' : 'fail'}>{r.state}</Tag><Mono>{r.jobId}</Mono>{r.taskId && <Link className="underline" to={`/proof/${r.taskId}`}>proof</Link>}<span className="text-muted">{new Date(r.startedAt).toLocaleString()} {r.elapsedMs ? `(${ms(r.elapsedMs)})` : ''}</span></li>)}</ul></section>
      )}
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
