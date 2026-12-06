/** The committed run log of `pnpm check:live --log`: one line per claim with its id and PASS / FAIL / UNKNOWN, and a headline whose count is the number of claims that ran. */
export type Row = { id: string; verdict: 'PASS' | 'FAIL' | 'UNKNOWN'; claim: string; detail: string };

export const logName = (now: Date) => `check-live-${now.toISOString().slice(0, 10)}.log`;

export function formatLog(rows: Row[], o: { web: string; api: string; now: Date; commit?: string }): string {
  const n = (v: Row['verdict']) => rows.filter(r => r.verdict === v).length;
  const head = `check:live  ${rows.length} claims: ${n('PASS')} PASS, ${n('FAIL')} FAIL, ${n('UNKNOWN')} UNKNOWN`;
  return [
    head,
    `run at ${o.now.toISOString()} (UTC), Concordium TESTNET, web ${o.web}, api ${o.api}${o.commit ? `, repository commit ${o.commit}` : ''}`,
    'UNKNOWN means a hosted dependency answered 429 or 5xx or the network or node was unreachable; it is not a pass.',
    '',
    ...rows.flatMap(r => [`${r.verdict.padEnd(7)} ${r.id}  ${r.claim}`, `        ${r.detail}`]),
    '',
    head, '',
  ].join('\n');
}
