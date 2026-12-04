import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { checkReceipt } from './receipt';
import { eudemo, short } from './format';
import type { RingsFields } from '../components/QuorumRings';

/** Reads /proof/:taskId and turns it into the ten facts the rings show. Signatures and the anchor are checked in this browser. */
export function useProofFields(taskId?: string | null, refetch = false) {
  const q = useQuery({ queryKey: ['proof', taskId], enabled: !!taskId, retry: 0, refetchInterval: refetch ? 4000 : false, queryFn: () => api<any>(`/proof/${taskId}`) }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const p = q.data;
  // Before release there is no signed proof, so the worker comes from the proof payload (newer API) or the task record
  const tq = useQuery({ queryKey: ['proof-task', taskId], enabled: !!taskId && !!p && !p.worker && !p.receipt?.envelope?.receipt?.workerAccount, retry: 0, queryFn: () => api<any>(`/tasks/${taskId}`) }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const workerAccount: string | undefined = p?.receipt?.envelope?.receipt?.workerAccount ?? p?.worker ?? tq.data?.task?.worker ?? undefined;
  const fields = useMemo<RingsFields | null>(() => {
    if (!p) return null;
    const r = p.receipt?.envelope?.receipt;
    let rc: ReturnType<typeof checkReceipt> | null = null;
    try { rc = p.receipt?.envelope ? checkReceipt(p.receipt.envelope, { pinnedPqKeyHash: p.receipt.pqKeyHashPinned, recordedHash: p.hashes?.receiptSha256, anchoredData: p.hashes?.anchoredData }) : null; } catch { rc = null; }
    const anchored: string | null = p.hashes?.anchoredData ?? null;
    return {
      task: p.taskId, agent: `#${p.agentToken}`, worker: short(workerAccount, 8, 6) || undefined, escrow: short(p.escrow?.account, 8, 6) || undefined,
      word: r?.nonceWord ?? null, verdict: r?.verdict ?? (p.status === 'released' ? 'approved' : null),
      decided: r?.decidedAt ? new Date(r.decidedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null,
      wage: r?.amountMicro ? `${eudemo(String(r.amountMicro))} EUDemo` : p.wage?.replace(/ \(.*\)$/, '').replace(/^(\d+\.\d*?)0+ /, '$1 ').replace(/\. /, '.0 '),
      ed25519: rc ? rc.verdict.ed25519 : null, mldsa65: rc ? rc.verdict.mldsa65 : null,
      anchor: anchored ? `HND1 ${short(anchored.slice(8), 8, 6)}` : null,
      anchorMatches: rc?.matchesAnchor ?? p.chain?.anchor?.matches ?? null,
    };
  }, [p, workerAccount]);
  return { q, fields, proof: p, workerAccount };
}
