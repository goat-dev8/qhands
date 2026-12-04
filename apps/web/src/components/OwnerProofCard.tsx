import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { api } from '../lib/api';
import { short } from '../lib/format';
import { Card, Tag, TxLink } from './ui';
import { BusinessProofBlock } from './BusinessProofCard';

const Tx = z.object({ hash: z.string(), explorer: z.string() });
export const OwnerProofSchema = z.object({
  token: z.string(), registryOwner: z.string().nullable().optional(), perAccountPerDay: z.number().optional(),
  ownerProof: z.object({ owner: z.string(), vraTx: Tx, vaaTx: Tx, bindingTx: Tx.nullable(), bindingHash: z.string(), validUntil: z.string(), expired: z.boolean(), at: z.string(), what: z.string() }).nullable(),
});

/** Public, read-only: has the registry owner account of this agent proven, with Verify & Access, that a verified adult controls it? */
export function OwnerProofCard({ token, compact }: { token: string; compact?: boolean }) {
  const q = useQuery({ queryKey: ['owner-proof', token], retry: 0, queryFn: () => api(`/agents/${token}/owner-proof`, OwnerProofSchema) });
  const p = q.data?.ownerProof;
  return (
    <Card>
      <h2 className="headline text-[21px]">Owner identity proof</h2>
      {q.isLoading && <p className="mt-1 text-sm text-muted">Reading the proof…</p>}
      {q.data && !p && <p className="mt-1 text-sm text-muted"><Tag kind="neutral">not proven yet</Tag> The owner account {q.data.registryOwner ? <span className="hash">{short(q.data.registryOwner, 8, 6)}</span> : null} has not yet shown a Verify &amp; Access presentation for this agent.</p>}
      {p && (
        <div className="mt-1 space-y-1 text-sm">
          <p><Tag kind={p.expired ? 'fail' : 'pass'}>{p.expired ? 'expired' : 'verified owner'}</Tag> Owner account <span className="hash">{short(p.owner, 8, 6)}</span> showed a Concordium Verify &amp; Access presentation (18+, residence). Valid until {p.validUntil.slice(0, 10)}.</p>
          {!compact && <p className="text-muted">{p.what}</p>}
          <p>Request anchor <TxLink hash={p.vraTx.hash} label="VRA" /> · audit anchor <TxLink hash={p.vaaTx.hash} label="VAA" />{p.bindingTx && <> · binding to token {q.data?.token} <TxLink hash={p.bindingTx.hash} label="binding" /></>}</p>
        </div>
      )}
      <p className="mt-2 text-sm"><Link className="underline" to={`/agents/${token}/owner`}>Prove ownership with the owner wallet →</Link></p>
      <BusinessProofBlock token={token} compact={compact} />
    </Card>
  );
}
