import { Card, Tag, TxLink, Source, ErrorBox } from './ui';
import { plain } from '../lib/api';
import { useRevokeEvidence } from '../lib/funnel';

/** The live, reversible revoke demo: a TEAM DEMO worker record expires, the next attest_release is refused with its named error, the record is restored. Real transactions. */
export function RevokePanel({ compact = false }: { compact?: boolean }) {
  const q = useRevokeEvidence();
  const e = q.data;
  return (
    <Card className="!p-5 sm:!p-6"><div data-testid="revoke-panel">
      <div className="mb-2 flex flex-wrap items-center gap-3"><h2 className="headline text-[26px] sm:text-[30px]">Revoke the worker, and the payment stops</h2><Tag kind="team">TEAM DEMO worker</Tag><Source kind="recorded" title="Real transactions from a run on 6 Dec 2026, linked; not re-run on page load" /></div>
      <p className="text-[15px] text-muted">At payment time the contract re-reads the worker record and the agent in the registry. Here a worker record is expired on chain; the next <span className="hash">attest_release</span> is refused with its named error; the record is then restored and the same call succeeds. No wage and no escrow are involved: the contract only decides.</p>
      {q.isLoading && <p className="mt-3 text-sm text-muted">Reading the recorded run…</p>}
      {q.isError && <div className="mt-3"><ErrorBox>{plain(q.error)}</ErrorBox></div>}
      {e && (
        <ol className="mt-4 space-y-2" data-testid="revoke-steps">
          {e.txs.map((t, i) => {
            const refused = !t.ok;
            return (
              <li key={t.hash} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-paper px-3 py-2 text-[14.5px]">
                <span aria-hidden className="inline-flex size-6 items-center justify-center rounded-full border-2 border-signal text-[13px] font-bold text-signal">{i + 1}</span>
                <span className="min-w-0 flex-1">{t.label}</span>
                {refused ? <Tag kind="fail">refused: {t.reject}</Tag> : <Tag kind="pass">accepted</Tag>}
                <TxLink hash={t.hash} />
              </li>
            );
          })}
        </ol>
      )}
      {e && !compact && <p className="mt-3 text-sm text-muted">After the restore the record is back to residence {e.recordAfterRestore?.residence}, valid until {e.recordAfterRestore ? new Date(e.recordAfterRestore.expiresMs).toISOString().slice(0, 10) : '?'} (it was {e.originalRecord.residence}, {new Date(e.originalRecord.expiresMs).toISOString().slice(0, 10)}). Control: the same <span className="hash">attest_release</span> {e.controlAccepted ? 'was accepted' : 'was not accepted'} afterwards. Evidence file <span className="hash">{e.file}</span>. {e.label}.</p>}
    </div></Card>
  );
}
