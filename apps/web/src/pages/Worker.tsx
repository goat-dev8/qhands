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
import { Btn, Card, ErrorBox, Sk, Source, linkBtn } from '../components/ui';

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
  const [sheet, setSheet] = useState<string | null>(null);
  const who = useQuery({ queryKey: ['who', sheet], enabled: !!sheet, retry: 0, queryFn: () => api(`/tasks/${sheet}/who`, WhoSchema) });
  const post = useMutation({ mutationFn: () => api('/demo/task', z.object({ taskId: z.string() }), { method: 'POST', body: { lat: center.lat, lon: center.lon } }), onSuccess: r => nav(`/w/task/${r.taskId}`) });
  const pick = useCallback((id: string) => setSheet(id), []);
  const pins = useMemo(() => (tasks.data ?? []).map(t => ({ id: t.id, lat: t.place.lat, lon: t.place.lon, label: `${eudemo(t.wageMicro)}`, selected: t.id === sheet })), [tasks.data, sheet]);
  const account = getWorkerAccount();

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="font-display text-3xl font-bold sm:text-4xl">Tasks near you</h1>
          <p className="text-muted">You see who's behind the agent. Your wage is locked before you leave.</p></div>
        <Link to="/w/me" className={linkBtn('quiet')}>{account ? 'My account' : 'Set up my account'}</Link>
      </div>
      {geo.status !== 'ok' && (
        <p className="mt-3 text-sm text-muted" role="status">
          {geo.status === 'asking' ? 'Asking for your location…' : geo.status === 'idle' ? '' : `${geo.message} Showing tasks around the recorded test place.`}{' '}
          {(geo.status === 'denied' || geo.status === 'unavailable') && <button className="min-h-11 font-semibold underline" onClick={ask}>Try again</button>}
        </p>
      )}
      <div className="mt-4">
        <Suspense fallback={<Sk className="h-64 w-full sm:h-80" />}><MapView center={center} pins={pins} onPick={pick} me={here} /></Suspense>
      </div>
      <div className="mt-5 flex items-center gap-2"><h2 className="font-display text-xl font-bold">Open tasks</h2><Source /></div>
      <div className="mt-3 space-y-3" aria-live="polite">
        {tasks.isLoading && Array.from({ length: 2 }, (_, i) => <Sk key={i} className="h-32 w-full" />)}
        {tasks.isError && <ErrorBox>{plain(tasks.error)}</ErrorBox>}
        {tasks.data?.length === 0 && (
          <Card>
            <p className="font-medium">No open task within 25 km of {here ? 'you' : 'the test place'}.</p>
            <p className="mt-1 text-sm text-muted">Have the labelled TEAM DEMO agent post a real one at {here ? 'your position' : 'the test place'}. It locks a 1.0 EUDemo test wage on testnet when you accept, and counts toward the 20 runs a day.</p>
            <Btn tone="primary" className="mt-3" busy={post.isPending} onClick={() => post.mutate()}>Post a TEAM DEMO task here</Btn>
            {post.isError && <div className="mt-3"><ErrorBox>{plain(post.error)}</ErrorBox></div>}
          </Card>
        )}
        {tasks.data?.map(t => <TaskCard key={t.id} t={t} onWho={() => setSheet(t.id)} />)}
      </div>
      {sheet && <WhoBehindSheet who={who.data} loading={who.isLoading} error={who.isError ? plain(who.error) : undefined} onClose={() => setSheet(null)} />}
    </div>
  );
}

export function TaskCard({ t, onWho }: { t: Task; onWho: () => void }) {
  return (
    <Card className="!p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium">{t.question}</p>
        <span className="num shrink-0 rounded-full bg-ink-tint px-2.5 py-1 text-sm font-semibold" aria-label={`wage ${eudemo(t.wageMicro)} EUDemo`}>{eudemo(t.wageMicro)} EUDemo</span>
      </div>
      <p className="mt-1 text-sm text-muted"><span className="num">{t.distanceM !== undefined ? km(t.distanceM) : ''}</span>{t.distanceM !== undefined ? ' away · ' : ''}<span className="num">{timeLeft(t.deadline)}</span> · {t.place.label || 'place'} · agent #{t.agentToken}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn tone="quiet" onClick={onWho}>Who's behind this agent</Btn>
        <Link to={`/w/task/${t.id}`} className={linkBtn('ink')}>Open task</Link>
      </div>
    </Card>
  );
}
