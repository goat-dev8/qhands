import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { WhoSchema } from '../lib/types';
import { useAgentProofs } from '../lib/agentProofs';
import { useVerdict, TEAM_RUN } from '../lib/funnel';
import { Card, Check, Mono, Sk, Source, Tag, TxLink } from './ui';
import { short, EXPLORER_ACCOUNT } from '../lib/format';

/** Both directions on one hire or proof page: who is behind the agent, and who receives the money (checked by the contract before money moves). */
export function BothDirections({ taskId }: { taskId: string }) {
  const who = useQuery({ queryKey: ['who', taskId], retry: 0, queryFn: () => api(`/tasks/${taskId}/who`, WhoSchema) });
  const proofs = useAgentProofs(who.data?.agentToken);
  const v = useVerdict({ task: taskId });
  const w = who.data, p = proofs.data?.ownerProof, b = proofs.data?.businessProof;
  const chk = (id: string) => v.data?.checks.find(c => c.id === id);
  const ok = (s?: string) => (s === 'pass' ? true : s === 'fail' ? false : null);
  return (
    <section aria-label="Both directions: who is behind the agent, who receives the money" className="grid gap-4 md:grid-cols-2" data-testid="both-directions">
      <Card>
        <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="headline text-[22px]">Who's behind the agent</h2><Source title="Registry and owner proof read just now" /></div>
        {who.isLoading && <Sk className="h-28 w-full" />}
        {w && <>
          <p className="mb-2 text-sm">Agent #{w.agentToken} {w.agentToken === '1716' && <Tag kind="team">{TEAM_RUN}</Tag>}</p>
          <ul className="space-y-1.5">
            <Check ok={w.badge.state === 'valid' ? true : w.badge.state === 'unknown' ? null : false}>Badge {w.badge.state} <span className="text-muted">({w.badge.reason})</span></Check>
            <Check ok={w.cardHashMatch}>Card hash {w.cardHashMatch ? 'equals' : 'does not equal'} the on-chain hash</Check>
            <Check ok={p ? !p.expired : null}>{p ? <>Owner proof: a verified adult controls the owner account <Mono>{short(p.owner, 8, 6)}</Mono>. <TxLink hash={p.vraTx.hash} label="VRA" /> · <TxLink hash={p.vaaTx.hash} label="VAA" /></> : 'No owner proof recorded for this agent.'}</Check>
            <Check ok={b ? !b.expired : null}>{b ? <>Business: {b.legalName}. Issuer stated: {b.issuerIdp === 2 ? 'Test IDP (Business), a simulated test issuer' : `identity provider ${b.issuerIdp}`}. <TxLink hash={b.vaaTx.hash} label="VAA" /></> : 'No business designation recorded.'}</Check>
          </ul>
        </>}
        {who.isError && <p className="text-sm text-muted">Could not read the agent right now.</p>}
      </Card>
      <Card>
        <div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="headline text-[22px]">Who receives the money</h2><Source title="Contract and worker record read just now" /></div>
        {v.isLoading && <Sk className="h-28 w-full" />}
        {v.data && <>
          <p className="mb-2 text-sm text-muted">Checked by the policy contract before any money moves. Worker account {v.data.subject.worker ? <a className="hash underline" href={EXPLORER_ACCOUNT(v.data.subject.worker)} target="_blank" rel="noreferrer">{short(v.data.subject.worker, 8, 6)} ↗</a> : 'none yet'}.</p>
          <ul className="space-y-1.5">
            {(['payee_binding', 'worker_credential', 'contract_decision'] as const).map(id => { const c = chk(id); return c ? <Check key={id} ok={ok(c.status)}><strong>{c.title}:</strong> <span className="text-muted">{c.detail}</span></Check> : null; })}
          </ul>
          <p className="mt-2 text-[13px] text-dim">Verdict for this task: <strong className="text-ink">{v.data.verdict}</strong>. <a className="underline" href={`/verdict?task=${taskId}`}>All six checks</a>.</p>
        </>}
        {v.isError && <p className="text-sm text-muted">The contract could not be read right now. Nothing is assumed.</p>}
      </Card>
    </section>
  );
}
