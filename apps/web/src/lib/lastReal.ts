import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MOCK } from './api';

/** The last real value this browser read, kept with its time, so a sleeping API never turns a number into 0 or a spinner. */
const K = (key: string) => 'qh.last.' + key;
export function readLast<T>(key: string): { v: T; at: number } | null { try { const r = localStorage.getItem(K(key)); return r ? JSON.parse(r) : null; } catch { return null; } }
export function writeLast<T>(key: string, v: T) { try { localStorage.setItem(K(key), JSON.stringify({ v, at: Date.now() })); } catch { /* storage blocked */ } }

export function useLastReal<T>(key: string, fn: () => Promise<T>, o: { refetchInterval?: number; enabled?: boolean } = {}) {
  const cached = useMemo(() => (MOCK ? null : readLast<T>(key)), [key]);
  const q = useQuery({
    queryKey: ['last', key], enabled: o.enabled, retry: 1, refetchInterval: o.refetchInterval,
    queryFn: async () => { const v = await fn(); if (!MOCK) writeLast(key, v); return v; },
    initialData: cached?.v, initialDataUpdatedAt: cached?.at,
  });
  const fresh = q.isFetchedAfterMount && q.isSuccess;
  return { data: q.data, at: q.dataUpdatedAt || null, fresh, stale: !!q.data && !fresh, loading: !q.data && q.isLoading, failed: !q.data && q.isError };
}
export function whenLabel(at: number | null | undefined): string {
  if (!at) return '';
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`; if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  const d = new Date(at); return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}
