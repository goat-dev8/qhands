import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { api } from '../lib/api';
import { short } from '../lib/format';
import { Tag, TxLink } from './ui';

const Tx = z.object({ hash: z.string(), explorer: z.string() });
export const BusinessProofSchema = z.object({
  token: z.string(), registryOwner: z.string().nullable().optional(), perAccountPerDay: z.number().optional(),
  designation: z.object({ businessAccount: z.string(), owner: z.string(), at: z.string() }).nullable().optional(),
  businessProof: z.object({
    owner: z.string(), businessAccount: z.string(), legalName: z.string(), legalCountry: z.string().nullable(), issuerIdp: z.number().nullable(), issuer: z.string(), simulatedIdentity: z.boolean(),
    vraTx: Tx, vaaTx: Tx, bindingTx: Tx.nullable(), bindingHash: z.string(),
    designation: z.object({ message: z.string(), signature: z.record(z.record(z.string())), signedBy: z.string(), check: z.string() }),
    validUntil: z.string(), expired: z.boolean(), at: z.string(), what: z.string(),
  }).nullable(),
});

/** Public, read-only: the business (legal name) that the registry owner of this agent designated, proven with Verify & Access. */
export function BusinessProofBlock({ token, compact }: { token: string; compact?: boolean }) {
  const q = useQuery({ queryKey: ['business-proof', token], retry: 0, queryFn: () => api(`/agents/${token}/business-proof`, BusinessProofSchema) });
  const p = q.data?.businessProof;
  return (
    <div className="mt-4 border-t border-line pt-3" data-testid="business-proof">
      <h3 className="font-semibold">Business behind the owner</h3>
      {q.data && !p && <p className="mt-1 text-sm text-muted"><Tag kind="neutral">no business proof yet</Tag> The owner account has not designated a business account with a proven legal name.</p>}
      {p && (
        <div className="mt-1 space-y-1 text-sm">
          <p><Tag kind={p.expired ? 'fail' : 'pass'}>{p.expired ? 'expired' : 'legal name proven'}</Tag> <strong>{p.legalName}</strong>{p.legalCountry ? <> ({p.legalCountry})</> : null}: business account <span className="hash">{short(p.businessAccount, 8, 6)}</span>, designated by the owner account <span className="hash">{short(p.owner, 8, 6)}</span> in its own wallet.</p>
          {p.simulatedIdentity && <p className="text-xs"><Tag kind="neutral">testnet · simulated business identity</Tag> Issued by Test IDP (Business). On testnet, Concordium provides Test IDP (Business) for company identities (Concordium team guidance, 3 Dec 2026). On mainnet the same flow uses Global FinReg (identity provider index 3). The legal name is test data, not checked against a company register.</p>}
          {!compact && <p className="text-muted">{p.what}</p>}
          {!compact && <p className="text-xs text-muted">Issuer: {p.issuer}</p>}
          <p>Request <TxLink hash={p.vraTx.hash} label="VRA" /> · audit <TxLink hash={p.vaaTx.hash} label="VAA" />{p.bindingTx && <> · binding to token {q.data?.token} <TxLink hash={p.bindingTx.hash} label="QHB1 binding" /></>}</p>
          {!compact && <details className="text-xs"><summary className="cursor-pointer underline">Owner's signed designation (re-check it yourself)</summary><pre className="mt-1 whitespace-pre-wrap break-all rounded bg-raise p-2">{p.designation.message}</pre><p className="hash mt-1 break-all">{JSON.stringify(p.designation.signature)}</p><p className="mt-1 text-muted">{p.designation.check}</p></details>}
        </div>
      )}
      <p className="mt-2 text-sm"><Link className="underline" to={`/agents/${token}/business`}>Prove the business with the owner and business wallets →</Link></p>
    </div>
  );
}
