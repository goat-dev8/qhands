import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { TaskSchema, WhoSchema, type Task } from '../lib/types';
import { RECORDED_RUN as R } from '../lib/recorded';
import { eudemo, km, timeLeft } from '../lib/format';
import { useGeo } from '../lib/useGeo';
import { getWorkerAccount } from '../lib/worker';
import { WhoBehindSheet } from '../components/WhoBehindSheet';
import { useAgentProofs } from '../lib/agentProofs';
import { Btn, Card, ErrorBox, Flap, PageHead, Sk, Source, StatRow, linkBtn } from '../components/ui';
import { ENFORCEMENT, ENFORCEMENT_NOTE, ENFORCEMENT_V2, ENFORCEMENT_NOTE_V2 } from '../lib/copy';

const MapView = lazy(() => import('../components/MapView'));
const DEFAULT = { lat: R.place.lat, lon: R.place.lon };

export default function Worker() {
  const nav = useNavigate();
  const { geo, ask } = useGeo(true);
  const here = geo.status === 'ok' ? { lat: geo.fix.lat, lon: geo.fix.lon } : null;
  const center = here ?? DEFAULT;
  const tasks = useQuery({
    queryKey: ['nearby', center.lat.toFixed(3), center.lon.toFixed(3)], retry: 0, refetchInterval: 10_000,
    queryFn: () => api(`/tasks/nearby?lat=${center.lat}&lon=${center.lon}&radiusKm=25`, z.object({ tasks: z.array(TaskSchema) })).then(r => r.tasks),
  });
  // real open tasks anywhere, shown only when none is near: nothing is invented, the list can be empty
  const elsewhere = useQuery({
    queryKey: ['nearby-any'], enabled: tasks.data?.length === 0, retry: 0, refetchInterval: 15_000,
    queryFn: () => api(`/tasks/nearby?lat=${center.lat}&lon=${center.lon}&radiusKm=20000`, z.object({ tasks: z.array(TaskSchema) })).then(r => r.tasks),
  });
  const [sheet, setSheet] = useState<string | null>(null);
  const who = useQuery({ queryKey: ['who', sheet], enabled: !!sheet, retry: 0, queryFn: () => api(`/tasks/${sheet}/who`, WhoSchema) });
  const proofs = useAgentProofs(who.data?.agentToken);
  const post = useMutation({ mutationFn: () => api('/demo/task', z.object({ taskId: z.string() }), { method: 'POST', body: { lat: center.lat, lon: center.lon } }), onSuccess: r => nav(`/w/task/${r.taskId}`) });
  const pick = useCallback((id: string) => setSheet(id), []);
  const pins = useMemo(() => (tasks.data ?? []).map(t => ({ id: t.id, lat: t.place.lat, lon: t.place.lon, label: `${eudemo(t.wageMicro)}`, selected: t.id === sheet, radiusM: t.radiusM })), [tasks.data, sheet]);
  const account = getWorkerAccount();

  const nearest = tasks.data?.[0];
  const big = 'text-[34px] sm:text-[44px]';
  return (
    <div>
      <PageHead title="Tasks near you" lead="You see who's behind the agent. Your wage is locked before you leave."
        aside={<Link to="/w/me" className={linkBtn('quiet')}>{account ? 'My account' : 'Set up my account'}</Link>} />
      {geo.status !== 'ok' && (
        <p className="mt-3 text-sm text-muted" role="status">
          {geo.status === 'asking' ? 'Asking for your location…' : geo.status === 'idle' ? '' : `${geo.message} Showing tasks around the recorded test place.`}{' '}
          {(geo.status === 'denied' || geo.status === 'unavailable') && <button className="min-h-11 font-semibold underline" onClick={ask}>Try again</button>}
        </p>
      )}
      <div className="mt-6"><StatRow n={3}>
        <div>{tasks.data ? <Flap acc value={tasks.data.length} className={big} label={`${tasks.data.length} open tasks`} /> : <Sk className="h-11 w-16" />}<p className="mt-2 text-[14.5px] text-muted">open {tasks.data?.length === 1 ? 'task' : 'tasks'} within 25 km of {here ? 'you' : 'the test place'}</p></div>
        <div>{nearest ? <Flap value={eudemo(nearest.wageMicro)} className={big} label={`${eudemo(nearest.wageMicro)} EUDemo`} /> : <Flap value="0.0" className={big} />}<p className="mt-2 text-[14.5px] text-muted">{nearest ? 'EUDemo on the nearest task, locked on chain when you accept' : 'EUDemo on offer right now'}</p></div>
        <div><Flap value={0} className={big} label="0 CCD" /><p className="mt-2 text-[14.5px] text-muted">CCD you need: fees are sponsored</p></div>
      </StatRow></div>
      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="lg:sticky lg:top-6 lg:self-start">
          <Suspense fallback={<Sk className="h-64 w-full sm:h-[420px]" />}><MapView center={center} pins={pins} onPick={pick} me={here} /></Suspense>
        </div>
        <div>
          <div className="mb-3 flex items-center gap-2"><h2 className="headline text-[28px]">Open tasks</h2><Source /></div>
          <div className="space-y-3" aria-live="polite">
            {tasks.isLoading && Array.from({ length: 2 }, (_, i) => <Sk key={i} className="h-40 w-full" />)}
            {tasks.isError && <ErrorBox>{plain(tasks.error)}</ErrorBox>}
            {tasks.data?.length === 0 && (
              <Card>
                <p className="font-medium">No open task within 25 km of {here ? 'you' : 'the test place'}.</p>
                <p className="mt-1 text-sm text-muted">Have the labelled TEAM DEMO agent post a real one at {here ? 'your position' : 'the test place'}. It locks a 1.0 EUDemo test wage on testnet when you accept, and counts toward the 30 runs a day.</p>
                <Btn tone="primary" className="mt-3" busy={post.isPending} onClick={() => post.mutate()}>Post a TEAM DEMO task here</Btn>
                {post.isError && <div className="mt-3"><ErrorBox>{plain(post.error)}</ErrorBox></div>}
              </Card>
            )}
            {tasks.data?.length === 0 && elsewhere.data && (elsewhere.data.length > 0
              ? <><p className="text-sm text-muted">{elsewhere.data.length} open {elsewhere.data.length === 1 ? 'task' : 'tasks'} elsewhere (real, posted by TEAM agents):</p>{elsewhere.data.map(t => <TaskCard key={t.id} t={t} onWho={() => setSheet(t.id)} />)}</>
              : <p className="text-sm text-muted">There is no open task anywhere on this server right now. Tasks that are already accepted or funded are not open; see them on the proof pages linked from /judges.</p>)}
            {tasks.data?.map(t => <TaskCard key={t.id} t={t} onWho={() => setSheet(t.id)} />)}
          </div>
        </div>
      </div>
      {sheet && <WhoBehindSheet who={who.data} loading={who.isLoading} error={who.isError ? plain(who.error) : undefined} proofs={proofs.data} proofsLoading={proofs.isLoading} onClose={() => setSheet(null)} />}
    </div>
  );
}

const KEYS_V1 = [['key 0', 'Agent'], ['key 1', 'You'], ['key 2', 'Verifier A'], ['key 3', 'Verifier B']] as const;
// custody v2 (new tasks): a fifth key, the worker's second key; threshold 4, the team holds 3
const KEYS_V2 = [['key 0', 'Agent'], ['key 1', 'You'], ['key 2', 'Verifier A'], ['key 3', 'Verifier B'], ['key 4', 'You']] as const;
// custody v3 (new tasks): no hirer key on the escrow; the worker holds two of the four keys
const KEYS_V3 = [['key 0', 'You'], ['key 1', 'You'], ['key 2', 'Verifier A'], ['key 3', 'Verifier B']] as const;
export function TaskCard({ t, onWho }: { t: Task; onWho: () => void }) {
  return (
    <Card className="space-y-4 !p-5">
      <p className="headline text-[22px] sm:text-[24px]">{t.question}</p>
      <div className="flex flex-wrap items-end gap-3"><Flap acc value={eudemo(t.wageMicro)} className="text-[38px]" label={`wage ${eudemo(t.wageMicro)} EUDemo`} /><span className="pb-1 text-[14px] leading-snug text-muted">EUDemo test wage,<br />locked on chain when you accept</span></div>
      <p className="text-sm text-muted"><span className="num">{t.distanceM !== undefined ? km(t.distanceM) : ''}</span>{t.distanceM !== undefined ? ' away · ' : ''}<span className="num">{timeLeft(t.deadline)}</span> · {t.place.label || 'place'} · agent #{t.agentToken}</p>
      <div className={`grid ${t.custody?.version === 2 ? 'grid-cols-5' : 'grid-cols-4'} gap-1.5`} aria-label={t.custody?.version === 3 ? 'Who can release the wage: all four of these keys, after the contract records its decision; you hold two, there is no hirer key' : t.custody?.version === 2 ? 'Who can release the wage: four of these five keys, after the contract records its decision; you hold two' : 'Who can release the wage: three of these four keys, after the contract records its decision (task from before custody v2)'}>
        {(t.custody?.version === 3 ? KEYS_V3 : t.custody?.version === 2 ? KEYS_V2 : KEYS_V1).map(([k, n]) => <span key={k} className={`rounded-lg border px-2 py-1.5 text-[12px] leading-tight ${n === 'You' ? 'border-signal text-signal' : 'border-line text-muted'}`}>{k}<b className={`block text-[13px] ${n === 'You' ? '' : 'text-ink'}`}>{n}</b></span>)}
      </div>
      <p className="text-[14px] text-muted">{t.custody?.version === 3 ? <>{ENFORCEMENT} {ENFORCEMENT_NOTE}</> : <>{ENFORCEMENT_V2} {ENFORCEMENT_NOTE_V2}</>}</p>
      <div className="flex flex-wrap gap-2">
        <Btn tone="quiet" onClick={onWho}>Who's behind this agent</Btn>
        <Link to={`/w/task/${t.id}`} className={linkBtn('primary')}>Open task</Link>
      </div>
    </Card>
  );
}
