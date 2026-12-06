import { A } from './A';
import { Card, Tag } from './ui';
import { VERIFIER_B_URL, E4B_TX } from '../lib/facts';

export const REAL_VS_SIMULATED: { real: string[]; simulated: string[] } = {
  real: [
    'Every transaction linked on this site is a finalized Concordium testnet transaction you can open.',
    'The policy contract decisions (post, accept, attest, and the refusals with their named errors) are read from the chain.',
    'The agent registry entries, badges and card hashes (the official check-badge endpoint answers for 1716 and 1722).',
    'The Verify & Access presentations of the team test identities (request and audit anchors).',
    'The node refusing every single key and every pair of keys of the escrow (the attack page asks the node).',
  ],
  simulated: [
    'EUDemo is a test token. Testnet CCD has no value. Nothing here is mainnet.',
    'TEAM DEMO workers and agents 1716 and 1722 are run by the team. They are not outside users and are never counted as users.',
    'The business owner proof comes from the Test IDP (Business), a simulated issuer where any data can be entered.',
    'The look-alike worker in the impostor pair holds a labelled TEAM DEMO record (no audit record behind it).',
    'The revoke demo and the impostor demo move no money: they exercise the contract only.',
  ],
};
export const NOT_BUILT = [
  'The paid x402 version of the free hire verdict (the free GET and the MCP tool exist).',
  'An independent operator for verifier B: it runs on its own host today, run by the same team. Production would use an independent party.',
  'Protocol-Level Locks (mainnet date 27 Jan 2027; nothing is claimed until a lock transaction is live on testnet).',
  'Any use by people outside the team, and mainnet.',
  'A published @qhands/verify package and GitHub Action (needs the owner\'s decision to publish).',
];

/** Judge-facing static copy: links to every funnel page and the honest boxes (also prerendered into /judges). */
export function JudgesStatic() {
  const links: [string, string, string][] = [
    ['/verdict', 'Free hire verdict', 'PAY, HOLD or BLOCK with six checks, no wallet.'], ['/impostor', 'Impostor pair', 'Same name, one worker refused by the contract.'],
    ['/revoke', 'Revoke demo', 'A worker record expires, the payment decision is refused, then restored.'], ['/verify', 'Verify without us', 'Official badge check, hashes, wallet-proxy, receipts, view_task.'],
    ['/audit', 'Wage ledger and watcher', 'Every wage on one line; flags any outflow without a contract decision.'], ['/integration', 'Integration map', 'Each component, where it is load-bearing, what breaks without it.'],
    ['/attack', 'Try to break it', 'Every key and every pair, refused by the node.'], ['/proof', 'Open a proof', 'Pick a real task; the browser rechecks the receipt.'],
  ];
  return (
    <>
      <Card>
        <h2 className="headline text-[24px]">Everything for a judge, in one place</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">{links.map(([to, t, d]) => <li key={to}><A to={to} className="block rounded-xl border border-line px-3 py-2 hover:border-signal"><span className="font-semibold underline">{t}</span><span className="block text-[13.5px] text-muted">{d}</span></A></li>)}</ul>
        <p className="mt-3 text-[14px] text-muted">Independent second verifier (its own host and secret): <a className="underline" href={VERIFIER_B_URL}>{VERIFIER_B_URL}</a>. The contract re-reads the registry and the worker record at every payment decision, <A to="/integration" className="underline">shown on the integration map</A>.</p>
        <p className="mt-2 text-[14px] text-muted">No outside users yet. The test the watcher flags in red, on purpose: <a className="hash underline" href={`https://ccdexplorer.io/testnet/transaction/${E4B_TX}`}>{E4B_TX.slice(0, 12)}…</a> (<A to="/audit" className="underline">E4b, explained on the ledger</A>).</p>
      </Card>
      <div className="grid gap-4 md:grid-cols-2" data-testid="real-vs-simulated">
        <Card><div className="flex items-center gap-2"><h2 className="headline text-[24px]">Real</h2><Tag kind="pass">on testnet</Tag></div><ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px] text-muted">{REAL_VS_SIMULATED.real.map(x => <li key={x}>{x}</li>)}</ul></Card>
        <Card><div className="flex items-center gap-2"><h2 className="headline text-[24px]">Simulated or team-run</h2><Tag kind="team">labelled</Tag></div><ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px] text-muted">{REAL_VS_SIMULATED.simulated.map(x => <li key={x}>{x}</li>)}</ul></Card>
      </div>
      <Card><div data-testid="not-built"><h2 className="headline text-[24px]">Not built yet</h2><ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px] text-muted">{NOT_BUILT.map(x => <li key={x}>{x}</li>)}</ul></div></Card>
    </>
  );
}
