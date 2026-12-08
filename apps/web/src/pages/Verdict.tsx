import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { useSearchParams } from 'react-router-dom';
import { Btn, Card, ErrorBox, PageHead, Sk, Source } from '../components/ui';
import { VerdictCard } from '../components/VerdictCard';
import { A } from '../components/A';
import { api, plain } from '../lib/api';
import { useLiveNumbers, useVerdict, VerdictSchema, TEAM_RUN } from '../lib/funnel';

const isTask = (s: string) => /^T-[0-9a-f]{6,16}$/.test(s.trim());

/** Free hire verdict: no wallet, no sign-in. */
export default function Verdict() {
  const [sp, setSp] = useSearchParams();
  const initial = sp.get('task') ?? sp.get('agent') ?? '1716';
  const [text, setText] = useState(initial);
  const mainnet = sp.get('network') === 'mainnet';
  const q = sp.get('task') && !mainnet ? { task: sp.get('task')! } : { agent: sp.get('agent') ?? '1716' };
  const tv = useVerdict(mainnet ? null : q);
  // mainnet is read-only: the official badge endpoint is asked with network=mainnet; tasks exist on testnet only
  const mv = useQuery({ queryKey: ['verdict-mainnet', q.agent], enabled: mainnet, retry: 0, staleTime: 30_000, queryFn: async () => {
    const r = await api(`/verdict?network=mainnet&agent=${encodeURIComponent(q.agent ?? '')}`, VerdictSchema.extend({ network: z.string().optional() }));
    // an API from before mainnet support answers with a testnet verdict: never show that as a mainnet answer
    if (r.network !== 'concordium-mainnet') throw new Error('This API does not answer mainnet verdicts yet. Nothing was decided for mainnet: hold the payment.');
    return r;
  } });
  const v = mainnet ? mv : tv;
  const live = useLiveNumbers();
  const go = (value: string) => { const x = value.trim(); if (!x) return; setText(x); setSp(mainnet ? { agent: x, network: 'mainnet' } : isTask(x) ? { task: x } : { agent: x }); };
  const newest = live.data?.newestReleased?.id;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Would you pay?" lead={<>Paste an agent or a task. You get <strong className="text-ink">PAY, HOLD or BLOCK</strong> and why. Free, no wallet.</>} aside={<Source title="Every check reads the official Concordium badge endpoint, the registry and the policy contract when you ask" />} />
      <Card>
        <form onSubmit={e => { e.preventDefault(); go(text); }} className="flex flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="verdict-input">Agent token, badge address or task id</label>
          <input id="verdict-input" value={text} onChange={e => setText(e.target.value)} placeholder="1716, JyP9XHSN14FyNf5JMmunJ or T-f73e0c2780" className="hash min-h-12 flex-1 rounded-xl border border-line bg-paper px-4 text-[15px] text-ink placeholder:text-dim" autoComplete="off" spellCheck={false} />
          <Btn type="submit" tone="primary" busy={v.isFetching}>Get the verdict</Btn>
        </form>
        <p className="mt-2 text-[14px] text-muted" data-testid="network-note">Testnet only. QHands does not run on mainnet, and a mainnet question (<span className="hash">network=mainnet</span>) is refused with 400 rather than answered with testnet data.</p>
        <div className="mt-3 flex flex-wrap gap-2 text-[14px]">
          <span className="text-muted">Try:</span>
          <Btn tone="quiet" className="!min-h-9 !px-3 !text-[13.5px]" onClick={() => go('1716')}>Agent 1716 (team-run)</Btn>
          <Btn tone="quiet" className="!min-h-9 !px-3 !text-[13.5px]" onClick={() => go('1722')}>Agent 1722 (team-run)</Btn>
          {newest && !mainnet && <Btn tone="quiet" className="!min-h-9 !px-3 !text-[13.5px]" onClick={() => go(newest)}>Newest released task {newest}</Btn>}
          <Btn tone="quiet" className="!min-h-9 !px-3 !text-[13.5px]" onClick={() => go('999999')}>An unregistered agent (999999)</Btn>
        </div>
      </Card>
      {v.isLoading && <div className="space-y-3" aria-label="Reading the chain"><Sk className="h-16 w-1/2" /><Sk className="h-24 w-full" /><Sk className="h-24 w-full" /></div>}
      {v.isError && <ErrorBox>{plain(v.error)} Nothing was decided: hold the payment.</ErrorBox>}
      {v.data && <Card><VerdictCard v={v.data} /></Card>}
      <Card>
        <h2 className="headline text-[24px]">Use it from an agent</h2>
        <p className="mt-2 text-[15px] text-muted">The same verdict is the MCP tool <span className="hash">hire_verdict</span> on the hosted QHands MCP server, and a plain GET:</p>
        <pre className="hash mt-2 overflow-x-auto whitespace-pre-wrap text-[13px]">{`curl -s "https://qhands-api.onrender.com/verdict?agent=1716"\ncurl -s "https://qhands-api.onrender.com/verdict?task=T-f73e0c2780"`}</pre>
        <p className="mt-3 text-[15px] text-muted">Rate limited to 20 requests a minute per client. {TEAM_RUN}: 1716 and 1722 are run by the QHands team. The paid x402 variant of this verdict is not built yet. To re-check any check without our site, see <A to="/verify" className="underline">/verify</A>.</p>
      </Card>
    </div>
  );
}
