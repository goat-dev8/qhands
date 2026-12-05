import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from './api';
import { OwnerProofSchema } from '../components/OwnerProofCard';
import { BusinessProofSchema } from '../components/BusinessProofCard';

/**
 * The registry owner's proofs for an agent token, read from the API just now: the owner's Verify & Access anchors (VRA, VAA, QHO1 binding)
 * and the business the owner designated (its anchors). Both are null when nothing is recorded for this token on this API.
 */
export const AgentProofsSchema = z.object({ token: z.string(), ownerProof: OwnerProofSchema.shape.ownerProof, businessProof: BusinessProofSchema.shape.businessProof });
export type AgentProofs = z.infer<typeof AgentProofsSchema>;

export function useAgentProofs(token: string | undefined) {
  return useQuery({ queryKey: ['agent-proofs', token], enabled: !!token, retry: 0, queryFn: () => api(`/agents/${token}/owner-proof`, AgentProofsSchema) });
}
