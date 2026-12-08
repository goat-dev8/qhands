import { Card, Mono, SectionTitle, Tag, TxLink } from './ui';
import { short } from '../lib/format';

type Tx = string | { hash: string } | null | undefined;
type Decision = 'attest_release' | 'attest_refund' | null | undefined;
const hashOf = (t: Tx): string | null => (!t ? null : typeof t === 'string' ? t : t.hash ?? null);
const ROWS: [key: string, label: string, what: string][] = [
  ['post', 'post_task', 'The agent posts the task; the contract asks the registry for the agent\'s badge in the same call.'],
  ['workerRecord', 'record_worker', 'The verifier records the worker after Verify & Access (residence, valid-until).'],
  ['accept', 'accept', 'The worker accepts; the contract checks the worker record, the residence and the deadline.'],
  ['submitProof', 'submit_proof', 'The worker submits the sealed-proof hash.'],
];
const ATTEST: Record<'attest_release' | 'attest_refund', string> = {
  attest_release: 'The verifier asks the contract to decide. Its answer is the decision; the release memo carries this transaction hash.',
  attest_refund: 'No proof came by the deadline: the verifier asks the contract to decide the no-show refund. The refund sends the wage back with the memo the worker pre-signed at accept.',
};

/** The decision kind of a task: from the API when it says so, else from the transactions that landed. */
export function decisionOf(policy: { decision?: Decision; memoKind?: string | null }, refunded?: boolean): 'attest_release' | 'attest_refund' {
  if (policy.decision === 'attest_refund' || policy.decision === 'attest_release') return policy.decision;
  return refunded || policy.memoKind === 'refund' ? 'attest_refund' : 'attest_release';
}

/** The contract's decision, as clickable transactions. Rows without a transaction say so. */
export function PolicyTxs({ policy, title = "The contract's decision", refunded }: { policy: { contract?: string | null; policyTaskId?: string | number | null; txs?: Record<string, Tx>; memo?: string | null; decision?: Decision; memoKind?: string | null }; title?: string; refunded?: boolean }) {
  const txs = policy.txs ?? {};
  const kind = decisionOf(policy, refunded);
  const rows: [string, string, string][] = [...ROWS, ['attest', kind, ATTEST[kind]]];
  return (
    <Card>
      <SectionTitle aside={<Tag kind="neutral">qhands_policy {policy.contract ?? ''}{policy.policyTaskId != null ? ` · task ${policy.policyTaskId}` : ''}</Tag>}>{title}</SectionTitle>
      <ul className="space-y-2 text-sm" data-testid="policy-txs">
        {rows.map(([k, label, what]) => { const h = hashOf(txs[k]); return (
          <li key={k} className="grid gap-x-3 sm:grid-cols-[120px_minmax(0,1fr)]"><span className="font-medium"><span className="hash text-[13px]">{label}</span></span>
            <span className="min-w-0">{h ? <TxLink hash={h} label={short(h, 12, 8)} /> : <span className="text-muted">not sent for this task</span>}<span className="block text-[13px] text-muted">{what}</span></span></li>
        ); })}
      </ul>
      {policy.memo && (kind === 'attest_refund'
        ? <p className="mt-3 text-sm">Refund memo <Mono>{policy.memo}</Mono>, {/^QHR\d:/.test(policy.memo) ? 'fixed when the worker pre-signed the refund at accept.' : 'which links the refund to the contract\'s attest.'}</p>
        : <p className="mt-3 text-sm">Release memo <Mono>{policy.memo}</Mono>, which links the payment to the contract's attest.</p>)}
    </Card>
  );
}
