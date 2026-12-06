import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from './api';
import { DemoStatusSchema } from './types';
import { getWorkerAccount } from './worker';
import { detectWallet, walletSiteState, type SiteState, type WalletInfo } from './wallet';
import { WORK_STEPS, workCurrent, nextLabel } from '../design/journeys';

export const MeSchema = z.object({
  account: z.string(), verification: z.object({ level: z.string(), ok: z.boolean(), label: z.string(), reason: z.string().nullable(), record: z.object({ vaaTx: z.string(), expiresMs: z.number(), residence: z.string() }).passthrough().nullable().optional() }),
  balance: z.object({ exists: z.boolean(), ccd: z.string(), eudemo: z.string(), allowListed: z.boolean() }).nullable(), balanceSource: z.string().nullable(),
  tasks: z.array(z.object({ id: z.string(), status: z.string(), wage: z.string(), txs: z.object({ release: z.object({ hash: z.string() }).nullable() }).passthrough(), receipt: z.any().nullable(), receiptHash: z.string().nullable() }).passthrough()),
});

/** The worker's place in the six-step work journey, from real state only: the saved account, the wallet, the API's verification level and the account's tasks. */
export function useWorkerJourney() {
  const [account, setAcc] = useState(getWorkerAccount() ?? '');
  useEffect(() => { const f = () => setAcc(getWorkerAccount() ?? ''); addEventListener('hands-worker', f); return () => removeEventListener('hands-worker', f); }, []);
  const demo = useQuery({ queryKey: ['demo-status'], retry: 0, queryFn: () => api('/demo/status', DemoStatusSchema) });
  const me = useQuery({ queryKey: ['me', account], enabled: account.length === 50, retry: 0, queryFn: () => api(`/worker/${account}`, MeSchema) });
  const [wallet, setWallet] = useState<WalletInfo | null>(null); const [site, setSite] = useState<SiteState | null>(null);
  useEffect(() => { try { void detectWallet().then(setWallet).catch(() => undefined); } catch { /* wallet module unavailable */ } }, []);
  useEffect(() => { try { if (wallet?.present) void walletSiteState().then(setSite).catch(() => undefined); } catch { /* wallet module unavailable */ } }, [wallet?.present, account]);
  const isDemo = !!account && account === demo.data?.team.workerAccount;
  const connected = isDemo || !!(account && site?.connected && site.accounts.includes(account));
  const level = me.data?.verification.level; const verified = level === 'V1' || level === 'DEV_DEMO';
  const tasks = me.data?.tasks ?? [];
  const active = tasks.find(t => t.status !== 'released' && t.status !== 'posted' && t.status !== 'refunded') ?? null;
  const newest = active ?? tasks[0] ?? null;
  const current = workCurrent({ connected, verified, taskStatus: newest?.status ?? null });
  const to = current <= 1 ? '/w/me' : current === 2 ? '/w' : current >= 6 ? '/w' : newest ? `/w/task/${newest.id}` : '/w';
  const next = current >= 6 ? 'Pick another task' : nextLabel(WORK_STEPS, current);
  return { account, current, to, next, connected, verified, active, loading: !!account && me.isLoading, wallet, site, me, demo, isDemo };
}
