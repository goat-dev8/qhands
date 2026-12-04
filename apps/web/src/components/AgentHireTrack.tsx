import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, plain, ApiError } from '../lib/api';
import { StepSchema } from '../lib/types';
import { Btn, Card, ErrorBox, Mono, SectionTitle, Tag, TxLink } from './ui';
import { StepTimeline } from './StepTimeline';
import { RecordedA2a } from './RecordedA2a';

const KEY = 'hands.try.a2a';
const Status = z.object({ team: z.object({ payerToken: z.string(), workerToken: z.string(), endpoint: z.string(), operatedBy: z.string() }), limit: z.object({ perDay: z.number(), leftToday: z.number() }), recent: z.array(z.object({ jobId: z.string(), state: z.string(), startedAt: z.string(), elapsedMs: z.number().optional(), tx: z.string().optional() })).optional() });
const Result = z.object({ tx: z.string(), amountMicro: z.string(), memo: z.string(), readbackOk: z.boolean(), payTo: z.string(), response: z.record(z.unknown()).optional(), attestation: z.object({ signatureOk: z.boolean() }).passthrough() }).passthrough();
const JobOut = z.object({ job: z.object({ id: z.string(), state: z.enum(['running', 'done', 'failed']), elapsedMs: z.number().optional(), steps: z.array(StepSchema), error: z.string().optional(), result: Result.optional() }) });

/** "Agent hires agent": the real hire_agent path on testnet. Agent 1716 pays worker agent 1722 over x402; both are operated by the QHands team. */
export function AgentHireTrack() {
  const [jobId, setJobId] = useState<string | null>(() => { try { return sessionStorage.getItem(KEY); } catch { return null; } });
  const [err, setErr] = useState<string | null>(null);
  const status = useQuery({ queryKey: ['a2a-status'], queryFn: () => api('/x402/demo/status', Status), retry: 0 });
  const job = useQuery({ queryKey: ['a2a-job', jobId], enabled: !!jobId, retry: 0, queryFn: () => api(`/x402/demo/run/${jobId}`, JobOut).then(r => r.job), refetchInterval: q => (!q.state.data || q.state.data.state === 'running' ? 1000 : false) });
  const start = useMutation({
    mutationFn: () => api('/x402/demo/run', z.object({ jobId: z.string() }), { method: 'POST', body: {} }),
    onMutate: () => setErr(null),
    onSuccess: r => { setJobId(r.jobId); try { sessionStorage.setItem(KEY, r.jobId); } catch { /* ok */ } },
    onError: e => { if (e instanceof ApiError && e.status === 409 && typeof e.body.jobId === 'string') { setJobId(e.body.jobId); return; } setErr(plain(e)); },
  });
  const j = job.data; const running = j?.state === 'running' || start.isPending;
  const left = status.data?.limit.leftToday;
  return (
    <Card className="mt-6">
      <SectionTitle aside={<><Tag kind="testnet">testnet</Tag><Tag kind="neutral">team-operated agents</Tag></>}>Agent hires agent</SectionTitle>
      <p className="max-w-[70ch] text-[15px] text-muted">Same rails, no human in the loop. QHands agent <Mono>#{status.data?.team.payerToken ?? '1716'}</Mono> hires worker agent <Mono>#{status.data?.team.workerToken ?? '1722'}</Mono> over x402. It first reads the worker's Concordium badge and card on chain, pays a small EUDemo price with a task memo, then checks the worker's signed result. Real testnet transactions; both agents are run by the QHands team, so this proves the rails, not a stranger's agent. Run it yourself from any MCP client with <Mono>hire_agent</Mono>: see <a className="underline" href="/judges">/judges</a>.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Btn tone="primary" busy={running} disabled={left === 0 || status.isError} onClick={() => start.mutate()} className="min-w-56">{running ? 'Paying on testnet…' : j ? 'Hire again' : 'Run agent hires agent'}</Btn>
        {left !== undefined && <span className="text-sm text-muted">{left} of {status.data!.limit.perDay} runs left today</span>}
      </div>
      {status.isError && <div className="mt-3"><ErrorBox>The live agent service is not reachable right now ({plain(status.error)}). It may be waking up; try again in a minute.</ErrorBox></div>}
      {err && <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>}
      {job.isError && <div className="mt-3"><ErrorBox>{plain(job.error)}</ErrorBox></div>}
      {j && (
        <div className="mt-5 grid gap-6 md:grid-cols-2">
          <StepTimeline steps={j.steps} />
          <div className="text-sm">
            {j.state === 'failed' && <ErrorBox>{j.error ?? 'The run stopped.'} Nothing is hidden: the steps show how far it got.</ErrorBox>}
            {j.state === 'done' && j.result && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                <dt className="text-muted">Payment</dt><dd><TxLink hash={j.result.tx} /> <span className="num">{(Number(j.result.amountMicro) / 1e6).toFixed(2)}</span> EUDemo (test token)</dd>
                <dt className="text-muted">Task memo</dt><dd><Mono>{j.result.memo}</Mono></dd>
                <dt className="text-muted">Read back</dt><dd>{j.result.readbackOk ? 'transfer and memo found on chain' : 'not confirmed'}</dd>
                <dt className="text-muted">Signed result</dt><dd>{j.result.attestation.signatureOk ? 'signature valid (Ed25519 and ML-DSA-65)' : 'signature NOT valid'}</dd>
                <dt className="text-muted">Worker said</dt><dd><Mono>{JSON.stringify(j.result.response ?? {})}</Mono></dd>
              </dl>
            )}
          </div>
        </div>
      )}
      {status.data?.recent && status.data.recent.length > 0 && (
        <section className="mt-6" aria-label="Recent agent-hires-agent runs"><h3 className="headline mb-2 text-xl">Recent agent-hires-agent runs</h3>
          <ul className="divide-y divide-line border-y border-line text-sm">{status.data.recent.map(r => <li key={r.jobId} className="flex flex-wrap items-center gap-2 py-2.5"><Tag kind={r.state === 'done' ? 'pass' : 'fail'}>{r.state}</Tag><Mono>{r.jobId}</Mono>{r.tx && <TxLink hash={r.tx} label="payment" />}<span className="text-muted">{new Date(r.startedAt).toLocaleString()}{r.elapsedMs ? ` (${(r.elapsedMs / 1000).toFixed(1)} s)` : ''}</span></li>)}</ul></section>
      )}
      <RecordedA2a />
    </Card>
  );
}
