/**
 * Runs the attack checks one after another, never two in flight. The node rate-limits bursts and the attack escrow nonce is shared,
 * so a parallel run would produce refusals for the wrong reason. Each `runOne` call reports its own result when it finishes.
 */
export async function runOneAtATime(ids: string[], runOne: (id: string) => Promise<void>): Promise<void> {
  for (const id of ids) await runOne(id);
}

/** Verdicts that are not an answer: the node did not respond, or our own code failed. They are shown as "not checked", never as refused or unexpected. */
export const NOT_CHECKED_VERDICTS = ['unavailable', 'error', 'local_error'] as const;
