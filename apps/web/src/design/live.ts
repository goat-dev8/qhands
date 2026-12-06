import { z } from 'zod';
import { api } from '../lib/api';
import { TaskSchema, type Task } from '../lib/types';
import { LiveNumbersSchema } from '../lib/funnel';
import { useLastReal } from '../lib/lastReal';

const ProofKnot = z.object({
  escrow: z.object({ custodyVersion: z.number().nullable().optional(), keyRoles: z.record(z.string()).nullable().optional() }).passthrough().nullable().optional(),
  chain: z.object({ releaseSignerSet: z.object({ senderKeyIndexes: z.array(z.number()) }).nullable().optional() }).passthrough().nullable().optional(),
  signerSets: z.object({ release: z.array(z.number()).nullable().optional() }).passthrough().nullable().optional(),
}).passthrough();
export interface KnotFacts { keyRoles: Record<string, string> | null; custody: 1 | 2 | 3 | undefined; signerIdx: number[] | null }
export const knotFactsFromProof = (p: z.infer<typeof ProofKnot> | undefined | null): KnotFacts => {
  const v = p?.escrow?.custodyVersion; const signerIdx = p?.chain?.releaseSignerSet?.senderKeyIndexes ?? p?.signerSets?.release ?? null;
  return { keyRoles: p?.escrow?.keyRoles ?? null, custody: v === 1 || v === 2 || v === 3 ? v : undefined, signerIdx };
};

/** The newest released task and the real signer set of its release (from /proof/:id). Last real value kept if the API sleeps. */
export function useHeroTask() {
  return useLastReal<{ task: Task; facts: KnotFacts }>('hero-task', async () => {
    const r = await api('/tasks?limit=20', z.object({ tasks: z.array(TaskSchema) }));
    const task = r.tasks.find(t => t.status === 'released' && t.txs.release) ?? null;
    if (!task) throw new Error('no released task yet');
    const proof = await api(`/proof/${task.id}`, ProofKnot).catch(() => null);
    return { task, facts: knotFactsFromProof(proof) };
  }, { refetchInterval: 60_000 });
}
export const useProofStrip = () => useLastReal('proof-strip', async () => {
  const [n, h, t] = await Promise.all([api("/funnel/live", LiveNumbersSchema), api("/history", z.object({ roots: z.array(z.object({ date: z.string(), anchorTx: z.string().nullable().optional() })) })).catch(() => null), api("/tasks?limit=200", z.object({ tasks: z.array(TaskSchema) })).catch(() => null)]);
  const wageMicro = t ? t.tasks.filter(x => x.status === "released").reduce((a, x) => a + BigInt(x.wageMicro), 0n).toString() : null;
  return { n, roots: h?.roots.length ?? null, wageMicro };
}, { refetchInterval: 45_000 });
