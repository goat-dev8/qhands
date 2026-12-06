import { Card, ErrorBox, PageHead, Sk, Source, Tag, TxLink, Mono, Btn } from '../components/ui';
import { A } from '../components/A';
import { plain } from '../lib/api';
import { explorerAccount, useImpostorEvidence, useImpostorLive } from '../lib/funnel';
import { short } from '../lib/format';

const Acct = ({ a }: { a: string }) => <a className="hash text-[13px] underline" href={explorerAccount(a)} target="_blank" rel="noreferrer">{short(a, 10, 6)} ↗</a>;

/** Two TEAM DEMO workers with one display name; the contract decides which one gets the task. */
export default function Impostor() {
  const live = useImpostorLive();
  const ev = useImpostorEvidence();
  const task = ev.data?.taskId;
  const tx = (re: RegExp) => ev.data?.txs.find(t => re.test(t.label));
  const bad = tx(/LOOK-ALIKE/), good = tx(/HONEST/);
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHead title="Same name. One is real." lead={<>An agent posts a task that needs a worker resident in <strong className="text-ink">{live.data?.country ?? ev.data?.country ?? 'US'}</strong>. Two workers show the name <strong className="text-ink">{live.data?.displayName ?? ev.data?.displayNameShownToTheAgent ?? 'Sam Rivera'}</strong>. The contract, not a human, picks the right one.</>}
        aside={<><Tag kind="team">TEAM DEMO</Tag><Source title="Contract answers read from testnet just now" /></>} />
      <p className="text-[14.5px] text-muted">Both workers are TEAM DEMO accounts run by the team (no outside users). The display name lives only in the app; the chain knows accounts. No new agent registration was made for this.</p>
      {(live.isLoading || ev.isLoading) && <Sk className="h-72 w-full" />}
      {live.isError && <ErrorBox>{plain(live.error)}</ErrorBox>}
      {live.data && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="!border-ok/50">
            <div className="flex items-center justify-between gap-2"><h2 className="headline text-[26px]">{live.data.displayName}</h2><Tag kind="pass">accepted</Tag></div>
            <p className="mt-1 text-sm text-muted">Account <Acct a={live.data.honest.account} /></p>
            <ul className="mt-3 space-y-1.5 text-[14.5px]">
              <li>Verify &amp; Access record on the contract: {live.data.honest.record ? <>residence <strong>{live.data.honest.record.residence}</strong>, valid until {live.data.honest.record.validUntil.slice(0, 10)}</> : 'none'}</li>
              <li>Backed by a real audit anchor: {live.data.honest.record && !live.data.honest.record.teamDemoRecord ? <><TxLink hash={live.data.honest.record.vaaTx} label="VAA" /></> : 'no (labelled team value)'}</li>
              <li>Fits this task ({live.data.country}): <strong>{live.data.honest.recordFitsTask ? 'yes' : 'no'}</strong></li>
            </ul>
            {good && <p className="mt-3 text-[14.5px]">The contract accepted the accept call: <TxLink hash={good.hash} label="accept tx" /></p>}
          </Card>
          <Card className="!border-bad/60">
            <div className="flex items-center justify-between gap-2"><h2 className="headline text-[26px]">{live.data.displayName}</h2><Tag kind="fail">refused by the contract</Tag></div>
            <p className="mt-1 text-sm text-muted">Account <Acct a={live.data.lookAlike.account} /> · look-alike</p>
            <ul className="mt-3 space-y-1.5 text-[14.5px]">
              <li>Record on the contract: {live.data.lookAlike.record ? <>residence <strong>{live.data.lookAlike.record.residence}</strong>{live.data.lookAlike.record.teamDemoRecord ? ', a labelled TEAM DEMO value (no audit record behind it)' : ''}</> : 'none'}</li>
              <li>Live answer of <span className="hash">accept</span> (dry run, no transaction): <strong className="text-bad-text" data-testid="lookalike-answer">{live.data.lookAlike.contractAnswer}</strong></li>
            </ul>
            {bad && <p className="mt-3 text-[14.5px]">The same refusal, on chain: <TxLink hash={bad.hash} label={`rejected ${bad.reject ?? ''}`} /> (the transaction finalized with the contract's named error; nothing moved)</p>}
          </Card>
        </div>
      )}
      <Card>
        <h2 className="headline text-[24px]">What the agent does</h2>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[15px] text-muted">
          <li>It posts task {task ?? '…'} for residents of {live.data?.country ?? 'US'} on the policy contract <span className="hash">{live.data?.contract ?? '<13232,0>'}</span> (the contract re-reads the agent's registry entry first).</li>
          <li>Both workers try to accept. The contract checks the worker record (Verify &amp; Access), its expiry and its country before it accepts anyone.</li>
          <li>The look-alike is refused with <span className="hash">WrongResidence</span>. The worker with the matching record is accepted. No money moved in this demo: the wage field is informational on the policy task.</li>
        </ol>
        {ev.data && <p className="mt-3 text-sm text-muted">Recorded run <span className="hash">{ev.data.file}</span> ({ev.data.at.slice(0, 19).replace('T', ' ')} UTC). {ev.data.label}.</p>}
        <div className="mt-3 flex flex-wrap gap-3"><A to="/attack" className="underline">All attack cases</A><A to="/verdict" className="underline">Free hire verdict</A>{live.data && <Btn tone="quiet" onClick={() => void live.refetch()} busy={live.isFetching}>Ask the contract again</Btn>}</div>
        <p className="mt-2 text-xs text-dim">Contract read at {live.data?.readAt} · {live.data?.source} · <Mono>{live.data?.lookAlike.account ? short(live.data.lookAlike.account, 8, 4) : ''}</Mono></p>
      </Card>
    </div>
  );
}
