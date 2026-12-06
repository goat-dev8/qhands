import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { TaskSchema } from '../lib/types';
import { Btn, Card, ErrorBox, PageHead, Sk, Source, Tag } from '../components/ui';
import { A } from '../components/A';
import { eudemo } from '../lib/format';
import { honestStatus } from '../lib/labels';

/** /proof with no task id: pick a real task or type one. Released tasks first. */
export default function ProofPicker() {
  const nav = useNavigate(); const [id, setId] = useState('');
  const q = useQuery({ queryKey: ['proof-picker'], retry: 0, queryFn: () => api('/tasks?limit=50', z.object({ tasks: z.array(TaskSchema) })) });
  const tasks = [...(q.data?.tasks ?? [])].sort((a, b) => Number(b.status === 'released') - Number(a.status === 'released'));
  const first = tasks.find(t => t.status === 'released');
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Open a proof." lead="Pick a real task (released ones first) or paste a task id. The proof page recomputes the receipt hash and both signatures in your tab and reads the anchor from the chain." aside={<Source />} />
      <Card>
        <form onSubmit={e => { e.preventDefault(); if (/^T-[0-9a-f]{6,16}$/.test(id.trim())) nav(`/proof/${id.trim()}`); }} className="flex flex-col gap-3 sm:flex-row">
          <label htmlFor="proof-id" className="sr-only">Task id</label>
          <input id="proof-id" value={id} onChange={e => setId(e.target.value)} placeholder={first ? `for example ${first.id}` : 'T-f73e0c2780'} className="hash min-h-12 flex-1 rounded-xl border border-line bg-paper px-4 text-[15px]" autoComplete="off" spellCheck={false} />
          <Btn type="submit" tone="primary" disabled={!/^T-[0-9a-f]{6,16}$/.test(id.trim())}>Open proof</Btn>
        </form>
        {first && <p className="mt-3 text-[14.5px]">Example: <A to={`/proof/${first.id}`} className="hash underline">{first.id}</A>, the newest released task.</p>}
      </Card>
      {q.isLoading && <Sk className="h-64 w-full" />}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      <ul className="space-y-2">{tasks.map(t => (
        <li key={t.id}><A to={`/proof/${t.id}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card px-4 py-3 hover:border-signal">
          <span className="hash text-[14px]">{t.id}</span><Tag kind={t.status === 'released' ? 'pass' : 'neutral'}>{honestStatus(t)}</Tag><span className="num text-[13.5px] text-muted">{eudemo(t.wageMicro)} EUDemo</span><span className="ml-auto text-[13px] text-muted">{t.deadline.slice(0, 10)}</span></A></li>))}</ul>
    </div>
  );
}
