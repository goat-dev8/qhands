import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../lib/api';
import { TaskSchema } from '../lib/types';
import { useWorkerJourney } from '../lib/journey';
import { Stepper } from '../design/Stepper';
import { HIRE_STEPS, WORK_STEPS, hireCurrentFromStatus, nextLabel } from '../design/journeys';
import { Knot } from '../design/Knot';
import { useHeroTask, useProofStrip } from '../design/live';
import { FlapCount } from '../landing/sections';
import { Reveal } from '../design/motion';
import { useDemoStatus } from '../lib/live';
import { PageHead, Sk, linkBtn, Flap } from '../components/ui';
import { whenLabel } from '../lib/lastReal';
import { eudemo } from '../lib/format';

function Door({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return <section className="flex flex-col rounded-3xl border border-line bg-card p-5 sm:p-7"><h2 className="headline text-[30px] sm:text-[36px]">{title}</h2><p className="mt-1 text-[16px] text-muted">{sub}</p>{children}</section>;
}

export default function Overview() {
  const wj = useWorkerJourney(); const hero = useHeroTask(); const strip = useProofStrip(); const demo = useDemoStatus();
  const agent = useQuery({ queryKey: ['agent', '1716'], retry: 0, refetchInterval: 15_000, queryFn: () => api('/agents/1716', z.object({ agentToken: z.string(), tasks: z.array(TaskSchema) }).passthrough()) });
  const newest = agent.data?.tasks[0];
  const hc = newest ? hireCurrentFromStatus(newest.status) : 0;
  const d = strip.data?.n;
  return (
    <div className="space-y-10">
      <PageHead title="Pick your door" lead="Both journeys end the same way: four keys agree, the coin lands." />
      <div className="grid gap-5 xl:grid-cols-2">
        <Reveal><Door title="I want to work" sub="Take a task near you and get paid in EUDemo.">
          <Stepper className="mt-6" labels={WORK_STEPS} current={wj.current} label="Work journey" />
          <div className="mt-6 flex flex-wrap items-center gap-3"><Link to={wj.to} className={linkBtn('primary')} data-testid="door-work">Continue: {wj.next} <span className="arr" aria-hidden>→</span></Link>{wj.account && <span className="text-[14.5px] text-muted">{wj.isDemo ? 'TEAM DEMO worker account' : 'Account saved'}</span>}</div>
        </Door></Reveal>
        <Reveal delay={80}><Door title="I build agents" sub="Hire a verified human from your own agent.">
          <Stepper className="mt-6" labels={HIRE_STEPS} current={hc} label="Hire journey" />
          <div className="mt-6 flex flex-wrap items-center gap-3"><Link to={newest && hc >= 5 ? `/proof/${newest.id}` : "/agents/1716"} className={linkBtn('quiet')} data-testid="door-agent">{newest ? (hc >= 5 ? 'See the newest proof' : `Continue: ${nextLabel(HIRE_STEPS, hc)}`) : 'Open the agent console'} <span className="arr" aria-hidden>→</span></Link><span className="text-[14.5px] text-muted">{newest ? <>Agent 1716, newest task <Link className="num underline" to={`/proof/${newest.id}`}>{newest.id}</Link></> : 'Agent 1716 (team demo)'}</span></div>
        </Door></Reveal>
      </div>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3" data-testid="kpis">
        <Link to="/audit" className="lift rounded-2xl border border-line bg-card p-5"><dt className="text-[15px] text-muted">Tasks released on testnet</dt><dd className="mt-2">{d ? <FlapCount value={d.released} className="text-[40px]" /> : <Sk className="h-12 w-24" />}</dd></Link>
        <Link to="/attack" className="lift rounded-2xl border border-line bg-card p-5"><dt className="text-[15px] text-muted">Attack attempts refused, wage moved {d?.attacks?.movedFunds ?? '…'} times</dt><dd className="mt-2">{d?.attacks ? <FlapCount value={d.attacks.passed} className="text-[40px]" /> : <Sk className="h-12 w-24" />}</dd></Link>
        <Link to="/try" className="lift rounded-2xl border border-line bg-card p-5"><dt className="text-[15px] text-muted">No-wallet runs left today</dt><dd className="mt-2">{demo.data ? <Flap value={demo.data.limit.leftToday} acc className="text-[40px]" label={`${demo.data.limit.leftToday} runs left`} /> : <Sk className="h-12 w-24" />}</dd></Link>
      </dl>
      <section aria-label="Newest released task" className="rounded-3xl border border-line bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3"><h2 className="headline text-[28px] sm:text-[34px]">The newest release</h2>{hero.data && <p className="text-[14.5px] text-muted">{hero.stale ? `Last read ${whenLabel(hero.at)}` : 'Read just now'} · <Link className="num underline" to={`/proof/${hero.data.task.id}`}>{hero.data.task.id}</Link> · {eudemo(hero.data.task.wageMicro)} EUDemo</p>}</div>
        {hero.data ? <div className="mx-auto mt-4 max-w-[520px]"><Knot {...hero.data.facts} state="released" releaseTx={hero.data.task.txs.release?.hash} /><p className="mt-3"><Link to={`/proof/${hero.data.task.id}`} className="font-semibold underline decoration-signal underline-offset-4">Open the proof →</Link></p></div> : <Sk className="mt-4 h-72 w-full" />}
      </section>
    </div>
  );
}
