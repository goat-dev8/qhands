import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from './api';
import { DemoStatusSchema, TaskSchema } from './types';

/** The newest task in this API's task book (real data; null when the book is empty or the API is offline). */
export function useLatest() {
  return useQuery({
    queryKey: ['latest-task'],
    queryFn: async () => { const r = await api('/tasks?limit=1', z.object({ tasks: z.array(TaskSchema) })); return r.tasks[0] ?? null; },
    refetchInterval: 15_000, retry: 0,
  });
}
/** The labelled TEAM DEMO setup the API reports (agent token, worker account, daily limit). */
export function useDemoStatus() {
  return useQuery({ queryKey: ['demo-status'], queryFn: () => api('/demo/status', DemoStatusSchema), retry: 0, refetchInterval: 20_000 });
}
