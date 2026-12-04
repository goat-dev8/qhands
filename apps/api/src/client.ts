/** Minimal JSON client for the Hands API. `target` is a base URL or anything with a fetch(Request) (a Hono app), so tests need no socket. */
export type FetchLike = (req: Request) => Response | Promise<Response>;

export class ApiError extends Error {
  constructor(public status: number, public body: any) { super(`${status} ${body?.error ?? ''}: ${body?.message ?? ''}`.trim()); this.name = 'ApiError'; }
}

export class HandsHttp {
  constructor(private target: string | { fetch: FetchLike }) {}
  async call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const init: RequestInit = { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) };
    const res = typeof this.target === 'string' ? await fetch(this.target.replace(/\/$/, '') + path, init) : await this.target.fetch(new Request('http://hands.local' + path, init));
    const text = await res.text();
    let json: any; try { json = text ? JSON.parse(text) : {}; } catch { json = { error: 'non_json', message: text.slice(0, 200) }; }
    if (!res.ok) throw new ApiError(res.status, json);
    return json as T;
  }
  get = <T = any>(path: string, headers?: Record<string, string>) => this.call<T>('GET', path, undefined, headers);
  post = <T = any>(path: string, body?: unknown, headers?: Record<string, string>) => this.call<T>('POST', path, body ?? {}, headers);
}
