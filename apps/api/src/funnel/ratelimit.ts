/** A small in-memory limiter for public read endpoints that call outside services: N requests per window per client, and a global ceiling. */
export class RateLimiter {
  private hits = new Map<string, number[]>(); private globalHits: number[] = [];
  constructor(private perClient: number, private windowMs: number, private globalMax: number, private now: () => number = Date.now) {}
  /** true when the request may go on */
  take(client: string): boolean {
    const t = this.now(), from = t - this.windowMs;
    this.globalHits = this.globalHits.filter(x => x > from);
    const mine = (this.hits.get(client) ?? []).filter(x => x > from);
    if (this.globalHits.length >= this.globalMax || mine.length >= this.perClient) { this.hits.set(client, mine); return false; }
    mine.push(t); this.globalHits.push(t); this.hits.set(client, mine);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some(x => x > from)) this.hits.delete(k);
    return true;
  }
}
export const clientOf = (h: (n: string) => string | undefined): string => (h('x-forwarded-for')?.split(',')[0].trim() || h('x-real-ip') || 'local').slice(0, 64);
