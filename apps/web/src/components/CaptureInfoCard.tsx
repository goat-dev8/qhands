import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { short } from '../lib/format';
import { Card, Mono, SectionTitle, Tag, TxLink } from './ui';

/** How the photo was taken, and the agent-to-agent photo check (agent 1716 paying agent 1722 over x402). Read from the server records. */
export function CaptureInfoCard({ taskId }: { taskId: string }) {
  const q = useQuery({ queryKey: ['capture-info', taskId], retry: 0, refetchInterval: 10_000, queryFn: () => api(`/tasks/${taskId}/capture-info`, undefined) as Promise<any> });
  const d = q.data; if (!d || (!d.phoneSession && !d.photoCheck)) return null;
  const pc = d.photoCheck;
  return (
    <Card>
      <SectionTitle>{d.phoneSession ? 'How the photo was taken, and the agent photo check' : 'Agent-to-agent photo check'}</SectionTitle>
      {d.phoneSession && (
        <div className="space-y-1 text-sm">
          <p><Tag kind="team">separate device</Tag> The photo was taken on a <strong>separate device</strong> (a phone), not in the wallet browser, through a one-time capture link bound to the worker's signed accept. The worker account <Mono>{short(d.assignedWorker ?? '', 8, 6)}</Mono> accepted on chain{d.acceptTx && <> (<TxLink hash={d.acceptTx.hash} label="accept tx" />)</>}, then signed a hand-over with its task key over the task, that accept transaction and the phone session. Only that signature opened the capture link, and it works once.</p>
          <p className="text-muted">The place of the task is where the phone shared its location, with consent. The phone's live camera frame carries the nonce word and the time; the API checks nonce, distance and dwell time before anything touches the chain. This is a signal, not a certainty: the capture link is a bearer token and a phone has no hardware attestation.</p>
          {d.handOver && <p>Hand-over signed {d.handOver.at.slice(0, 19).replace('T', ' ')} UTC, key <Mono>{short(d.handOver.workerPublicKey ?? '', 8, 6)}</Mono>, signature <Mono>{short(d.handOver.signature ?? '', 10, 6)}</Mono>.</p>}
          {d.photo && <p>Photo received {d.photo.takenAt.slice(0, 19).replace('T', ' ')} UTC (plain hash <Mono>{short(d.photo.plaintextSha256 ?? '', 10, 6)}</Mono>).</p>}
        </div>
      )}
      <div className="mt-3 border-t border-line pt-3 text-sm">
        <p className="font-semibold">Agent 1722 photo check</p>
        {pc?.status === 'paid' && pc.tx ? (
          <p>Agent 1716 paid agent 1722 {pc.amountMicro ? Number(pc.amountMicro) / 1e6 : ''} EUDemo over x402 (<TxLink hash={pc.tx.hash} label="payment" />). 1722 fetched the photo, hashed it and signed (Ed25519 + ML-DSA-65) that it {pc.match ? <Tag kind="pass">matches</Tag> : <Tag kind="fail">does NOT match</Tag>} sha256 <Mono>{short(pc.sha256 ?? '', 10, 6)}</Mono>; signature {pc.attestationOk ? 'valid' : 'INVALID'}. {pc.photo}</p>
        ) : <p className="text-muted">{pc?.reason ? `Not run: ${pc.reason}` : 'Not run for this task yet.'}</p>}
              {pc?.binding && <ul className="mt-2 space-y-1" data-testid="photo-binding">{pc.binding.map((b: { label: string; ok: boolean; detail: string }) => <li key={b.label}>{b.ok ? <Tag kind="pass">checked</Tag> : <Tag kind="fail">failed</Tag>} {b.label} <span className="text-muted">({b.detail})</span></li>)}</ul>}
      </div>
    </Card>
  );
}
