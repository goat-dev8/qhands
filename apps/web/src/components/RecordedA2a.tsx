import { A2A_RUNS, explorerTx } from '../lib/a2aRuns';

/** The recorded agent-to-agent runs, with full hashes. Shown even when no live run has happened since the server last slept. */
export function RecordedA2a({ heading = 'Recorded agent-to-agent runs (real testnet transactions)' }: { heading?: string }) {
  return (
    <section className="mt-6" aria-label="Recorded agent-to-agent runs">
      <h3 className="headline mb-2 text-xl">{heading}</h3>
      <p className="mb-2 text-sm text-muted">Both sides are TEAM agents (1716 and 1722), not third parties. The run list above only holds runs since the server last woke up; these are kept in the repository under evidence/.</p>
      <ul className="divide-y divide-line border-y border-line text-sm">
        {A2A_RUNS.map(r => (
          <li key={r.key} className="py-2.5">
            <div>{r.label} <span className="text-muted">· {r.at}</span></div>
            <a className="break-all font-mono text-[12.5px] underline" href={explorerTx(r.hash)} target="_blank" rel="noreferrer">{r.hash}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
