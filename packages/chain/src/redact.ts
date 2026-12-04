/**
 * Redaction of anything that could be a secret before it reaches a log, an error message or a file.
 * An SDK error once echoed a seed phrase, so every error that leaves this package goes through safeErr().
 */
const registered = new Set<string>();

/** Register an exact secret string (seed phrase, key hex, token). It is replaced wherever it appears. */
export function registerSecret(value: string | undefined | null): void {
  if (value && value.length >= 8) registered.add(value);
}

export function redact(input: unknown): string {
  let s = typeof input === 'string' ? input : String(input);
  for (const sec of registered) if (s.includes(sec)) s = s.split(sec).join('<secret>');
  return s
    .replace(/\b(?:[a-z]{3,8}[ \t,]+){11,23}[a-z]{3,8}\b/g, '<words>') // 12 to 24 word runs (seed phrase shaped)
    .replace(/\b[0-9a-fA-F]{64,}\b/g, '<hex>') // 32+ byte hex (keys, seeds)
    .replace(/\b(?:sk|pk|key|token|secret|seed|mnemonic|private[_-]?key)[\w-]*\s*[:=]\s*\S+/gi, m => m.split(/[:=]/)[0] + '=<redacted>')
    .replace(/[A-Za-z0-9_\-+/=]{48,}/g, '<long>');
}

export function safeErr(e: unknown): string {
  const any = e as { name?: string; message?: unknown; code?: unknown } | null | undefined;
  const name = any?.name ?? 'Error';
  const code = any?.code !== undefined ? ` [${redact(String(any.code))}]` : '';
  return `${name}${code}: ${redact(any?.message ?? e).slice(0, 400)}`;
}

/** Error whose message is already redacted. Original cause is deliberately NOT retained. */
export class ChainError extends Error {
  readonly code?: string;
  readonly kind: 'node_rejected' | 'transient' | 'timeout' | 'other';
  constructor(e: unknown, kind?: ChainError['kind']) {
    super(safeErr(e));
    this.name = 'ChainError';
    const c = (e as { code?: unknown })?.code;
    this.code = c === undefined ? undefined : String(c);
    this.kind = kind ?? classify(e);
  }
}

const TRANSIENT = new Set(['UNAVAILABLE', 'DEADLINE_EXCEEDED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'RESOURCE_EXHAUSTED', '14', '4', '8']);
export function classify(e: unknown): ChainError['kind'] {
  const code = String((e as { code?: unknown })?.code ?? '');
  const msg = String((e as { message?: unknown })?.message ?? '');
  if (/timed out|timeout/i.test(msg)) return 'timeout';
  if (code === 'INVALID_ARGUMENT' || code === '3' || /Verification failed|invalid signatures/i.test(msg)) return 'node_rejected';
  if (TRANSIENT.has(code) || /ECONNRESET|socket hang up|UNAVAILABLE|fetch failed/i.test(msg)) return 'transient';
  return 'other';
}
