import { Card, Mono, SectionTitle, Tag, TxLink } from './ui';
import { short } from '../lib/format';

type Tx = string | { hash: string } | null | undefined;
const hashOf = (t: Tx): string | null => (!t ? null : typeof t === 'string' ? t : t.hash ?? null);
const ROWS: [key: string, label: string, what: string][] = [
  ['post', 'post_task', 'The agent posts the task; the contract asks the registry for the agent\'s badge in the same call.'],
  ['workerRecord', 'record_worker', 'The verifier records the worker after Verify & Access (residence, valid-until).'],
  ['accept', 'accept', 'The worker accepts; the contract checks the worker record, the residence and the deadline.'],
  ['submitProof', 'submit_proof', 'The worker submits the sealed-proof hash.'],
  ['attest', 'attest_release', 'The verifier asks the contract to decide. Its answer is the decision; the release memo carries this transaction hash.'],
];

/** The contract's decision, as clickable transactions. Rows without a transaction say so. */
export function PolicyTxs({ policy, title = "The contract's decision" }: { policy: { contract?: string | null; policyTaskId?: string | number | null; txs?: Record<string, Tx>; memo?: string | null }; title?: string }) {
  const txs = policy.txs ?? {};
  return (
    <Card>
      <SectionTitle aside={<Tag kind="neutral">qhands_policy {policy.contract ?? ''}{policy.policyTaskId != null ? ` · task ${policy.policyTaskId}` : ''}</Tag>}>{title}</SectionTitle>
      <ul className="space-y-2 text-sm" data-testid="policy-txs">
        {ROWS.map(([k, label, what]) => { const h = hashOf(txs[k]); return (
          <li key={k} className="grid gap-x-3 sm:grid-cols-[120px_minmax(0,1fr)]"><span className="font-medium"><span className="hash text-[13px]">{label}</span></span>
            <span className="min-w-0">{h ? <TxLink hash={h} label={short(h, 12, 8)} /> : <span className="text-muted">not sent for this task</span>}<span className="block text-[13px] text-muted">{what}</span></span></li>
        ); })}
      </ul>
      {policy.memo && <p className="mt-3 text-sm">Release memo <Mono>{policy.memo}</Mono>, which links the payment to the contract's attest.</p>}
    </Card>
  );
}
