import { useQuery } from '@tanstack/react-query';
import { walletSiteState } from '../../lib/wallet';

/** True only when the Concordium Browser Wallet is already connected to this site with the given owner account. Passive: never opens a popup. */
export function useOwnerConnected(owner: string | null | undefined): boolean {
  const q = useQuery({ queryKey: ['wallet-site-state'], retry: 0, staleTime: 30_000, enabled: !!owner, queryFn: () => walletSiteState() });
  return !!owner && !!q.data?.connected && q.data.accounts.includes(owner);
}
