import { A } from './A';
import { VERIFIER_B_URL } from '../lib/facts';

export const NOT_YET: { q: string; a: string }[] = [
  { q: 'Is this on mainnet?', a: 'No. Everything runs on the Concordium testnet and the wage is EUDemo, a test token. The path to mainnet is written down on the roadmap page, with dates.' },
  { q: 'Who uses it?', a: 'No outside users yet. The hirer agents (1716 and 1722) and every demo worker are run by the team and labelled TEAM DEMO. We do not count them as users.' },
  { q: 'Can the team move a wage without the contract deciding?', a: 'Not alone. New tasks (custody v3) put four keys on the escrow, the worker’s two keys plus verifier A and verifier B, and need all four; the hirer has no key on it. The node refused every 1-, 2- and 3-key subset (run them on the attack page). What remains until Protocol-Level Locks: the worker and both verifier services colluding. On the hosted demo the worker is a labelled team demo account, so there the team holds all four keys. Older v1 and v2 tasks can still be moved by a hirer, worker and one verifier (E4b); the watcher on the audit page flags any transfer the contract did not decide and publishes the one test that did it.' },
  { q: 'Is the worker identity real?', a: 'The Verify and Access record is real for the team test identities. Outside people have not used it yet. The business owner proof comes from the Test IDP (Business), a simulated issuer, and says so.' },
  { q: 'What else is not built?', a: 'The paid x402 version of the free verdict, an independent operator for verifier B, mobile wallet hardening, and anything on mainnet. See the judges page.' },
];

/** Static (no data hooks): rendered live on the home page and prerendered into the HTML at build time. */
export function HomeCopy() {
  return (
    <>
      <section aria-labelledby="how" className="mx-auto max-w-[1240px] border-t border-line py-12">
        <h2 id="how" className="headline mb-4 text-[30px] sm:text-[36px]">How it works, in four lines</h2>
        <ol className="grid gap-3 text-[16px] text-muted sm:grid-cols-2 lg:grid-cols-4">
          <li className="rounded-xl border border-line bg-card p-4"><strong className="text-ink">1. Who.</strong> The agent shows its registry badge, card hash and owner proof. The worker shows an age and country record.</li>
          <li className="rounded-xl border border-line bg-card p-4"><strong className="text-ink">2. Lock.</strong> The wage is locked in an escrow account before the worker leaves. The contract holds nothing; it decides.</li>
          <li className="rounded-xl border border-line bg-card p-4"><strong className="text-ink">3. Proof.</strong> The worker sends a live photo with a one-time word. The contract re-reads the registry and the worker record, then decides.</li>
          <li className="rounded-xl border border-line bg-card p-4"><strong className="text-ink">4. Release.</strong> Verifiers sign only after the contract decided. Every step has a transaction you can open.</li>
        </ol>
      </section>
      <section aria-labelledby="notyet" className="mx-auto max-w-[1240px] border-t border-line py-12" data-testid="not-yet">
        <h2 id="notyet" className="headline mb-4 text-[30px] sm:text-[36px]">Not yet</h2>
        <dl className="grid gap-3 md:grid-cols-2">{NOT_YET.map(f => <div key={f.q} className="rounded-xl border border-line bg-card p-4"><dt className="font-semibold text-ink">{f.q}</dt><dd className="mt-1 text-[15px] text-muted">{f.a}</dd></div>)}</dl>
        <p className="mt-4 text-[14px] text-muted">Check without trusting us: <A to="/verify" className="underline">how to verify everything yourself</A> · independent verifier B: <a className="underline" href={VERIFIER_B_URL}>{VERIFIER_B_URL.replace('https://', '')}</a> · <A to="/integration" className="underline">integration map</A>.</p>
      </section>
    </>
  );
}
