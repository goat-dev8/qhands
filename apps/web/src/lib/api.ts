import type { z } from 'zod';
import { mockFetch } from './mock';

/** Recorded-data mode for the local smoke test only (VITE_MOCK=1 at build time, or ?mock=1 on a dev server). Production builds always talk to the live API. */
export const MOCK: boolean = (() => {
  if (import.meta.env.VITE_MOCK === '1') return true;
  if (!import.meta.env.DEV) return false;
  try {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('mock') === '1') { sessionStorage.setItem('hands.mock', '1'); return true; }
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('hands.mock') === '1';
  } catch { return false; }
})();

export class ApiError extends Error {
  constructor(public status: number, public body: { error?: string; message?: string; [k: string]: unknown }) { super(body?.message ?? `HTTP ${status}`); this.name = 'ApiError'; }
}

export interface Req { method?: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal }

export async function api<T = unknown>(path: string, schema?: z.ZodType<T>, req: Req = {}): Promise<T> {
  const init: RequestInit = { method: req.method ?? 'GET', headers: { 'content-type': 'application/json', ...req.headers }, body: req.body === undefined ? undefined : JSON.stringify(req.body), signal: req.signal };
  const res = MOCK ? await mockFetch(path, init) : await fetch('/api' + path, init);
  const text = await res.text();
  let json: unknown; try { json = text ? JSON.parse(text) : {}; } catch { json = { error: 'non_json', message: `The API answered with something that is not JSON (HTTP ${res.status}). Is it running?` }; }
  if (!res.ok) throw new ApiError(res.status, json as ApiError['body']);
  return schema ? schema.parse(json) : (json as T);
}

/** One plain sentence for any failure, for display. */
export function plain(e: unknown): string {
  if (e instanceof ApiError) return e.body?.message ? String(e.body.message) : `HTTP ${e.status}`;
  if (e instanceof TypeError) return 'Cannot reach the Hands API. It may be offline; recorded data is shown where available.';
  return e instanceof Error ? e.message : String(e);
}
