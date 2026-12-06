import { A, Ext } from './A';
import { AGENTS, POLICY_INSTANCES, explorerInstance } from '../lib/facts';

const ROWS: { part: string; where: ReactNodeLike; proof: ReactNodeLike; without: string }[] = [
  { part: 'Concordium ID, Verify & Access (V&A)', where: 'The worker\'s 18+ and country are checked before accept; the agent owner shows a VRA/VAA owner proof; the business designation comes from the Test IDP (Business) on testnet.', proof: <><A to="/agents/1716/owner" className="underline">owner proof</A>, <A to="/impostor" className="underline">look-alike refused</A></>, without: 'The contract refuses accept: no worker record.' },
  { part: 'Agent Registry (CIS-8004) and the badge', where: <>post_task, accept_as_agent and attest_release all read agentOf. The release re-reads the registry and the worker record at the payment decision, not only at the start. The card hash is on chain.</>, proof: <><A to="/verify" className="underline">official check</A>, <A to="/revoke" className="underline">revoke demo</A></>, without: 'No task can be posted and none can be released.' },
  { part: 'x402 (own facilitator, 9 checks)', where: 'Agent 1716 pays reference worker agent 1722, and 1716 is paid for its own service. The memo carries the order.', proof: <A to="/judges" className="underline">agent-to-agent runs</A>, without: 'No agent-to-agent payment.' },
  { part: 'PLT EUDemo', where: 'Every wage. Memos HND1A:<attest tx> and the pre-signed refund memo tie each transfer to a contract decision.', proof: <A to="/audit" className="underline">wage ledger and watcher</A>, without: 'No wage.' },
  { part: 'Sponsored transactions', where: 'The worker holds 0 CCD; every fee is sponsored, including the worker\'s accept.', proof: <A to="/judges" className="underline">wallet run</A>, without: 'Workers cannot act.' },
  { part: 'Agent Registry MCP (official)', where: 'Counterparty badge checks before hire and pay. The free verdict calls the official check-badge endpoint first.', proof: <A to="/verdict" className="underline">free verdict</A>, without: 'No counterparty check.' },
  { part: 'CIS-8', where: 'The EVM key of agent 1716 is bound (473bd689…).', proof: <A to="/judges" className="underline">binding run</A>, without: 'The cross-chain key binding disappears; nothing else breaks.' },
  { part: 'RegisterData anchors', where: 'Consent (QHC1), receipts, Art. 12 records, business binding (QHB1), and watcher report hashes.', proof: <A to="/audit" className="underline">anchored reports</A>, without: 'No public record to compare against.' },
];
type ReactNodeLike = import('react').ReactNode;

export function IntegrationMap({ compact = false }: { compact?: boolean }) {
  return (
    <div>
      <div className="overflow-x-auto rounded-2xl border border-line"><table className="w-full min-w-[820px] text-left text-[14px]" data-testid="integration-map">
        <thead className="bg-raise text-muted"><tr>{['Concordium component', 'Where it is load-bearing', 'Live proof', 'Remove it and…'].map(h => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody>{ROWS.map(r => <tr key={r.part} className="border-t border-line align-top"><td className="px-3 py-2 font-semibold">{r.part}</td><td className="px-3 py-2 text-muted">{r.where}</td><td className="px-3 py-2">{r.proof}</td><td className="px-3 py-2 text-muted">{r.without}</td></tr>)}</tbody></table></div>
      {!compact && <div className="mt-4 rounded-2xl border border-line bg-card p-4 text-[15px]">
        <p className="font-semibold">The contract re-reads the registry at every decision</p>
        <p className="mt-1 text-muted">The policy contract <Ext href={explorerInstance(POLICY_INSTANCES.current)}>{`<${POLICY_INSTANCES.current},0>`}</Ext> calls the registry's <span className="hash">agentOf</span> at <span className="hash">post_task</span>, at <span className="hash">accept_as_agent</span> and again at <span className="hash">attest_release</span>, where it also re-checks the worker's Verify &amp; Access record. If a record has expired or an agent is no longer Active, the payment decision is refused with a named error. Watch it happen on <A to="/revoke" className="underline">the revoke demo</A>. Agents {AGENTS['1716'].token} and {AGENTS['1722'].token} are team-run, not outside users.</p>
      </div>}
    </div>
  );
}
