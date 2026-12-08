import { Card, ErrorBox, PageHead, Sk, Source, Tag, TxLink, Mono } from '../components/ui';
import { A } from '../components/A';
import { Fold } from '../design/blocks';
import { plain } from '../lib/api';
import { E4B_TX, custodyText, useAudit } from '../lib/funnel';
import { eudemo, short } from '../lib/format';

const WATCH = { matched: { kind: 'pass' as const, t: 'matched' }, flagged: { kind: 'fail' as const, t: 'flagged' }, none: { kind: 'neutral' as const, t: 'no outflow' }, unread: { kind: 'recorded' as const, t: 'not read' } };

type AuditData = { watcher: { flagged: number; flaggedOutflows: { task: string | null }[] }; totals: { reconciles: boolean; unexplainedMicro: string } };
/** One line above the totals. Every number is read from the API report, none is written here. */
export function flagLine(d: AuditData): string {
  const n = d.watcher.flagged;
  const inBook = d.watcher.flaggedOutflows.filter(f => !!f.task).length, outside = d.watcher.flaggedOutflows.length - inBook;
  const book = `${inBook} from ${inBook === 1 ? 'a task-book escrow' : 'task-book escrows'}`;
  const what = inBook === 0 ? 'outflows from test escrows outside the task book' : outside === 0 ? book : `${outside} outflow${outside === 1 ? '' : 's'} from test escrows outside the task book and ${book}`;
  const rec = d.totals.reconciles && BigInt(d.totals.unexplainedMicro) === 0n ? 'hosted wages reconcile to 0' : `hosted wages do not reconcile (difference ${d.totals.unexplainedMicro} micro-EUDemo)`;
  return n === 0 ? `0 flagged; ${rec}.` : `${n} flagged = ${what} (listed below); ${rec}.`;
}

/** The wage ledger: every wage on one line, totals that reconcile to the micro-EUDemo, and the watcher that flags any outflow without a contract decision. */
export default function Audit() {
  const q = useAudit();
  const d = q.data && !('computing' in q.data && q.data.computing) ? q.data : null;
  return (
    <div className="space-y-6">
      <PageHead title="Every wage, on one line." lead={<>Every wage, and a <strong className="text-ink">watcher</strong> that flags any outflow no contract decision backs. We publish the run that convicts us: <A to="#e4b" className="underline">E4b is red</A>.</>}
        aside={d ? <Source title="Read from the testnet by the API (cached for up to 20 minutes)" /> : undefined} />
      {q.isLoading && <div className="space-y-3"><Sk className="h-24 w-full" /><Sk className="h-72 w-full" /></div>}
      {q.data && 'computing' in q.data && q.data.computing && <Card><p className="font-semibold">Reading the chain…</p><p className="mt-1 text-muted">{q.data.message}</p></Card>}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      {d && <>
        <p className="text-[15px]" data-testid="audit-flag-line"><a href="#watcher" className="font-semibold underline">{flagLine(d)}</a></p>
        <Card><div data-testid="audit-totals">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {([['Funded', d.totals.fundedMicro], ['Released to workers', d.totals.releasedMicro], ['Refunded to agents', d.totals.refundedMicro], ['Still locked', d.totals.stillInEscrowMicro], ['Unexplained', d.totals.unexplainedMicro]] as const).map(([k, v]) => (
              <div key={k}><div className="num text-[26px] font-semibold">{eudemo(BigInt(v) < 0n ? -BigInt(v) : v)}{BigInt(v) < 0n ? ' (short)' : ''}</div><div className="text-[13.5px] text-muted">{k} · EUDemo</div></div>))}
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-2 text-[14.5px]"><Tag kind={d.totals.reconciles ? 'pass' : 'fail'}>{d.totals.reconciles ? 'reconciles to the micro-EUDemo' : 'does not reconcile'}</Tag>
            <span className="text-muted">{d.totals.tasks} tasks · {d.totals.fundedMicro} micro funded = {d.totals.releasedMicro} + {d.totals.refundedMicro} + {d.totals.flaggedOutMicro} (flagged, task book only) + {d.totals.stillInEscrowMicro} locked, difference {d.totals.unexplainedMicro}.</span></p>
          <p className="mt-1 text-[13px] text-dim">{d.totals.formula}</p>
          {d.unread.length > 0 && <p className="mt-2 text-sm text-amber-text">Not read this time (so not counted as reconciled): {d.unread.join(', ')}.</p>}
        </div></Card>

        <Card>
          <div className="flex flex-wrap items-center gap-3"><h2 className="headline text-[26px]" id="watcher">The watcher</h2><Tag kind={d.watcher.flagged ? 'fail' : 'pass'}>{d.watcher.flagged} flagged of {d.watcher.outflowsRead} outflows (all escrows, incl. test escrows)</Tag><Tag kind="neutral">{d.watcher.escrowsWatched} escrows watched</Tag></div>
          <p className="mt-2 text-[13.5px] text-dim" data-testid="watcher-scope">{d.watcher.scope ?? 'Scope: all outflows, including test escrows named only in the evidence files. The "flagged" figure in the ledger totals covers the task book only.'}</p>
          <div className="mt-3"><Fold title="How the watcher works, and its limits"><p>{d.watcher.method}</p><ul className="list-disc space-y-1 pl-5">{d.watcher.limits.map(l => <li key={l}>{l}</li>)}</ul></Fold></div>
          <ul className="mt-4 space-y-3" aria-label="Flagged outflows">
            {d.watcher.flaggedOutflows.map(f => (
              <li key={f.tx} id={f.tx === E4B_TX ? 'e4b' : undefined} className="rounded-xl border border-bad/60 bg-bad-tint p-3" data-testid={f.tx === E4B_TX ? 'flag-e4b' : 'flag'}>
                <div className="flex flex-wrap items-center gap-2"><Tag kind="fail">flagged</Tag><TxLink hash={f.tx} /><span className="num text-[13px] text-bad-text">{eudemo(f.amountMicro)} EUDemo out of <Mono>{short(f.escrow, 8, 4)}</Mono></span>{f.task && <A to={`/proof/${f.task}`} className="underline">{f.task}</A>}</div>
                <p className="mt-1 text-[14px] text-bad-text">{f.reason}</p>
              </li>))}
            {d.watcher.flagged === 0 && <li className="text-sm text-muted">No flagged outflow.</li>}
          </ul>
          <p className="mt-3 text-[13px] text-dim">Report sha256 <Mono>{d.watcher.reportSha256}</Mono> · generated {d.generatedAt}</p>
        </Card>

        <Card className="overflow-hidden !p-0">
          <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-[13.5px]" data-testid="audit-table">
            <thead className="bg-raise text-muted"><tr>{['Task', 'Custody', 'Escrow', 'Fund tx', 'Release or refund tx', 'Wage EUDemo', 'Receipt', 'Status', 'Watcher'].map(h => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{d.rows.map(r => (
              <tr key={r.task} className="border-t border-line align-top">
                <td className="px-3 py-2"><A to={`/proof/${r.task}`} className="hash underline">{r.task}</A><div className="text-[13px] text-dim">agent {r.agentToken}{r.agentToken === '1716' ? ' (team-run)' : ''}</div></td>
                <td className="px-3 py-2">{custodyText(null, r.custodyVersion).replace(/^custody /, '')}</td>
                <td className="px-3 py-2">{r.escrow ? <a className="hash underline" href={`https://ccdexplorer.io/testnet/account/${r.escrow}`} target="_blank" rel="noreferrer">{short(r.escrow, 6, 4)}</a> : '-'}</td>
                <td className="px-3 py-2">{r.fundTx ? <TxLink hash={r.fundTx} /> : '-'}</td>
                <td className="px-3 py-2">{r.releaseTx ? <><span className="text-ok-text">release </span><TxLink hash={r.releaseTx} /></> : r.refundTx ? <><span className="text-amber-text">refund </span><TxLink hash={r.refundTx} /></> : '-'}{r.attestTx && <div className="text-[13px] text-dim">attest <TxLink hash={r.attestTx} label={short(r.attestTx, 6, 4)} /></div>}</td>
                <td className="num px-3 py-2">{eudemo(r.wageMicro)}</td>
                <td className="px-3 py-2">{r.receipt.present ? <>signed{r.receipt.signaturesOk === true ? ' ✓' : r.receipt.signaturesOk === false ? ' (key not this server\'s)' : ''}{r.receipt.anchored ? ', anchored' : ''}</> : <span className="text-muted">none</span>}</td>
                <td className="px-3 py-2"><div>{r.displayStatus}</div>{r.label && <div className="mt-1 max-w-[34ch] text-[13px] text-amber-text">{r.label}</div>}</td>
                <td className="px-3 py-2"><Tag kind={WATCH[r.watcher].kind}>{WATCH[r.watcher].t}</Tag>{r.reconciles === false && <div className="mt-1 text-[13px] text-bad-text">balance differs</div>}</td>
              </tr>))}</tbody></table></div>
        </Card>
      </>}
      <p className="text-sm text-muted">Re-check any line without us on <A to="/verify" className="underline">/verify</A>. Testnet only; EUDemo is a test token; the agents here are team-run, not outside users.</p>
    </div>
  );
}
