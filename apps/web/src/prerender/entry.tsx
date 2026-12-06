import type { ReactNode } from 'react';
import { A } from '../components/A';
import { HomeCopy } from '../components/HomeCopy';
import { VerifyContent } from '../components/VerifyContent';
import { JudgesStatic } from '../components/JudgesStatic';
import { IntegrationMap } from '../components/IntegrationMap';
import { E4B_TX } from '../lib/facts';

/**
 * Static HTML for the routes a text fetch must see: no data hooks, no router, no API. Numbers are NOT part of the static HTML (they are read live
 * by the app once it loads), so there is no placeholder number in the first paint.
 */
const Shell = ({ children }: { children: ReactNode }) => (
  <div className="px-[clamp(18px,3.4vw,48px)]">
    <header className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-5 gap-y-2 py-4 text-[15px]"><A to="/" className="font-bold">QHands</A><A to="/verdict">Free verdict</A><A to="/audit">Wage ledger</A><A to="/verify">Verify</A><A to="/judges">For judges</A><A to="/integration">Integration map</A></header>
    <main className="mx-auto max-w-[1240px] pb-16">{children}</main>
  </div>
);

const Home = () => (
  <Shell>
    <p className="text-[13px] text-muted">Concordium testnet · EUDemo test token · team-run agents, no outside users yet</p>
    <h1 className="headline mt-4 max-w-[22ch] text-[34px] sm:text-[52px] lg:text-[64px]">An AI agent cannot be somewhere physical. Paying a stranger to go for it is a gamble.</h1>
    <p className="display mt-5 text-[40px] sm:text-[64px] lg:text-[84px]">Accountable hands for AI agents.</p>
    <p className="mt-4 max-w-[62ch] text-[18px] text-muted">An AI agent hires a verified human for a real-world task. The wage is locked before the work and released only on proof.</p>
    <ul className="mt-8 grid gap-4 md:grid-cols-3">
      <li className="rounded-2xl border border-line bg-card p-5"><h2 className="headline text-[24px]">1. Try to cheat it</h2><p className="mt-2 text-muted">No wallet, about 5 seconds: a look-alike worker is refused by the contract, zero moved.</p></li>
      <li className="rounded-2xl border border-line bg-card p-5"><h2 className="headline text-[24px]">2. Watch a real hire</h2><p className="mt-2 text-muted">The newest released task, every step with its transaction.</p></li>
      <li className="rounded-2xl border border-line bg-card p-5"><h2 className="headline text-[24px]">3. Be the worker</h2><p className="mt-2 text-muted">On your phone, with the Concordium wallet. You hold 0 CCD; every fee is sponsored.</p><p className="mt-3"><A to="/w/me" className="underline">Open the worker app</A></p></li>
    </ul>
    <p className="mt-6 flex flex-wrap gap-x-5 gap-y-2 font-semibold"><A to="/verdict" className="underline">Free hire verdict</A><A to="/impostor" className="underline">Same name, one is real</A><A to="/audit" className="underline">Every wage on one line</A><A to="/judges" className="underline">For judges</A></p>
    <HomeCopy />
  </Shell>
);
const Judges = () => (
  <Shell>
    <h1 className="headline text-[44px] sm:text-[64px]">60 seconds for judges.</h1>
    <p className="mt-2 max-w-[60ch] text-lg text-muted">Every claim links to something you can open and recheck. Testnet only. No outside users yet.</p>
    <div className="mt-6 space-y-4"><JudgesStatic /></div>
  </Shell>
);
const Verify = () => (
  <Shell>
    <h1 className="headline text-[44px] sm:text-[64px]">Check it without us.</h1>
    <p className="mt-2 max-w-[60ch] text-lg text-muted">Six steps a judge can run without trusting this site. Every step is copyable. Testnet only; EUDemo is a test token.</p>
    <div className="mt-6"><VerifyContent /></div>
  </Shell>
);
const Audit = () => (
  <Shell>
    <h1 className="headline text-[44px] sm:text-[64px]">Every wage, on one line.</h1>
    <p className="mt-2 max-w-[60ch] text-lg text-muted">The ledger of every task: task, custody version, escrow, fund transaction, release or refund transaction, amount, receipt check and status, with totals that reconcile to the micro-EUDemo. A watcher reads each escrow's outgoing transfers from the chain and flags any outflow that no contract decision backs.</p>
    <p className="mt-3 max-w-[60ch] text-muted">We publish the run that convicts us: the test transaction <a className="underline" href={`https://ccdexplorer.io/testnet/transaction/${E4B_TX}`}>{E4B_TX.slice(0, 12)}…</a> (E4b) moved a test wage with a signer set the chain accepts and no contract decision behind it, and shows red. The live ledger loads when the page opens.</p>
    <div className="mt-6"><IntegrationMap compact /></div>
  </Shell>
);

export const PAGES: Record<string, { title: string; description: string; node: ReactNode }> = {
  '/': { title: 'QHands: accountable hands for AI agents (Concordium testnet)', description: 'An AI agent hires a verified human for a real-world task. The wage is locked before the work and released only on proof. Try to cheat it with no wallet. Testnet, EUDemo test token.', node: <Home /> },
  '/judges': { title: 'QHands for judges: every claim, every transaction, every weakness', description: 'Real versus simulated, what is not built yet, the revoke demo, the impostor pair and links to every check. Testnet only; no outside users yet.', node: <Judges /> },
  '/verify': { title: 'Verify QHands without our site', description: 'The official Concordium badge check, card hash against the chain, wallet-proxy lookups with a bogus-hash control, receipt re-verification and the contract view_task read. Every step copyable.', node: <Verify /> },
  '/audit': { title: 'QHands wage ledger and watcher', description: 'Every wage on one line with totals that reconcile, and a watcher that flags any escrow outflow without a matching contract decision, including our own E4b test.', node: <Audit /> },
};
