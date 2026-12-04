/** Canonical JSON: sorted keys, no whitespace, UTF-8. Rejects values JSON cannot represent stably. */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(v: unknown): unknown {
  if (v === null) return null;
  const t = typeof v;
  if (t === 'string' || t === 'boolean') return v;
  if (t === 'number') {
    if (!Number.isFinite(v as number)) throw new Error('canonical JSON: non-finite number');
    return v;
  }
  if (t === 'bigint') throw new Error('canonical JSON: bigint not allowed, use a decimal string');
  if (t === 'undefined' || t === 'function' || t === 'symbol') throw new Error('canonical JSON: unsupported ' + t);
  if (Array.isArray(v)) return v.map(sortValue);
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o).sort()) {
    if (o[k] === undefined) throw new Error('canonical JSON: undefined at key ' + k);
    out[k] = sortValue(o[k]);
  }
  return out;
}

export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
