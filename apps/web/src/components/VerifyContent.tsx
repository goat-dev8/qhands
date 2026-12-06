import { CopyBlock } from './CopyBlock';
import { A, Ext } from './A';
import { AGENTS, E4B_TX, POLICY_INSTANCES, REGISTRY, explorerInstance, explorerAccount } from '../lib/facts';

const BADGE = (addr: string) => `ADDR=${addr}
J=$(curl -s "https://agent-registry-mcp.concordium.com/v1/check-badge/$ADDR?network=testnet")
echo "$J" | jq '{badge_valid, issues, owner: .on_chain.owner_account, status: .on_chain.status, onchain_hash: .on_chain.metadata_hash_hex, card_sha256}'`;
const CARD = (addr: string) => `ADDR=${addr}
J=$(curl -s "https://agent-registry-mcp.concordium.com/v1/check-badge/$ADDR?network=testnet")
echo "on chain : $(echo "$J" | jq -r .on_chain.metadata_hash_hex)"
echo "card file: $(curl -s "$(echo "$J" | jq -r .agent_uri)" | sha256sum | cut -d' ' -f1)"`;
const RELEASE = 'TX=<a release or fund tx hash from /audit>\ncurl -s "https://wallet-proxy.testnet.concordium.com/v0/submissionStatus/$TX" | jq .';
const BOGUS = 'curl -s "https://wallet-proxy.testnet.concordium.com/v0/submissionStatus/0000000000000000000000000000000000000000000000000000000000000000"\n# a hash that does not exist answers {"status":"absent"}: the lookup is a real check, not a rubber stamp';
const PROOF = `TASK=T-f73e0c2780
curl -s "https://qhands-api.onrender.com/proof/$TASK" > proof.json
jq '{status, receipt: .receipt.verify, receiptSha256: .hashes.receiptSha256, anchorMatches: .chain.anchor.matches, bogusControlRejected: .chain.bogusHashControl.pass, releaseSigners: .chain.releaseSignerSet.senderKeyIndexes}' proof.json`;
const VIEWTASK = '# inside a clone of the repo (see step 5): instance 13232 or 13225, then the policy task id\nnpx tsx scripts/view-task.ts 13232 7';
const VIEW = 'git clone https://github.com/goat-dev8/qhands && cd qhands && pnpm install\nnpx tsx scripts/check-live.ts --task T-f73e0c2780   # re-runs the claims from outside, against the node and the hosted services';

const Step = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
  <section className="rounded-2xl border border-line bg-card p-4 sm:p-5" aria-labelledby={`v${n}`}>
    <h2 id={`v${n}`} className="headline flex items-center gap-3 text-[24px]"><span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-signal text-sm font-bold text-signal">{n}</span>{title}</h2>
    <div className="mt-3 space-y-3 text-[15px] text-muted">{children}</div>
  </section>
);

/** Static content (no data hooks), so it is also prerendered into /verify at build time. */
export function VerifyContent() {
  return (
    <div className="space-y-4">
      <Step n={1} title="Is the badge valid? Ask Concordium, not us.">
        <p>The official badge check is Concordium's own endpoint. We do not sit in the middle. Run it for both team agents (1716 is the hirer, 1722 is the reference worker agent; both are team-run, not outside users). HTTP 429 means the endpoint is rate limiting you: wait and retry. It is not a pass.</p>
        <CopyBlock label={`agent ${AGENTS['1716'].token}, ${AGENTS['1716'].address}`} text={BADGE(AGENTS['1716'].address)} />
        <CopyBlock label={`agent ${AGENTS['1722'].token}, ${AGENTS['1722'].address}`} text={BADGE(AGENTS['1722'].address)} />
        <p className="text-[13.5px]">Without jq: open <Ext href={`https://agent-registry-mcp.concordium.com/v1/check-badge/${AGENTS['1716'].address}?network=testnet`}>the 1716 check</Ext> or <Ext href={`https://agent-registry-mcp.concordium.com/v1/check-badge/${AGENTS['1722'].address}?network=testnet`}>the 1722 check</Ext> in a browser.</p>
      </Step>
      <Step n={2} title="Does the card equal what the chain says?">
        <p>The registry stores the sha256 of the card at registration. Hash the file the card URL serves and compare. The two values must be identical.</p>
        <CopyBlock label="agent 1716" text={CARD(AGENTS['1716'].address)} />
        <CopyBlock label="agent 1722" text={CARD(AGENTS['1722'].address)} />
      </Step>
      <Step n={3} title="Look at the chain yourself (CCDExplorer)">
        <ul className="list-disc space-y-1 pl-5">
          <li>Agent registry (CIS-8004) <Ext href={explorerInstance(REGISTRY)}>{`<${REGISTRY},0>`}</Ext>: the token entries for 1716 and 1722.</li>
          <li>Policy contract for new tasks <Ext href={explorerInstance(POLICY_INSTANCES.current)}>{`<${POLICY_INSTANCES.current},0>`}</Ext>; the earlier instance <Ext href={explorerInstance(POLICY_INSTANCES.previous)}>{`<${POLICY_INSTANCES.previous},0>`}</Ext>. Both are testnet.</li>
          <li>Owner account of both agents' hirer side: <Ext href={explorerAccount('3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A')}>3a822ptQ…</Ext>. Every transaction on this site links to its page on <Ext href="https://ccdexplorer.io/testnet">ccdexplorer.io/testnet</Ext>.</li>
          <li>The one transaction we publish as flagged by our own watcher (E4b): <Ext href={`https://ccdexplorer.io/testnet/transaction/${E4B_TX}`}>{E4B_TX.slice(0, 12)}…</Ext>, explained on <A to="/audit" className="underline">/audit</A>.</li>
        </ul>
      </Step>
      <Step n={4} title="Look a transaction up without our API, with a control">
        <p>The public wallet-proxy answers for any transaction hash. First a real hash from <A to="/audit" className="underline">/audit</A>, then a hash that cannot exist, to prove the lookup can say no.</p>
        <CopyBlock label="a real transaction" text={RELEASE} />
        <CopyBlock label="bogus-hash control" text={BOGUS} />
      </Step>
      <Step n={5} title="Re-verify a receipt">
        <ol className="list-decimal space-y-1 pl-5">
          <li>Fetch the proof of any released task (the list is on <A to="/audit" className="underline">/audit</A>).</li>
          <li>The receipt carries two signatures (Ed25519 and ML-DSA-65). Its sha256 must equal the data of the anchor transaction on chain; the proof JSON says whether it does and runs a bogus-hash control.</li>
          <li>The release transfer must carry the memo <span className="hash">HND1A:&lt;attest tx&gt;</span> (or the pre-signed refund memo), and the attest transaction must be a finalized <span className="hash">attest_release</span> on the policy contract. The release signer set (key indexes) is read from the chain.</li>
          <li>Or open <A to="/proof" className="underline">/proof</A>: the browser recomputes the hash and both signatures in the tab.</li>
        </ol>
        <CopyBlock label="proof of a released task" text={PROOF} />
        <CopyBlock label="re-run every claim from outside (needs Node 20+ and pnpm)" text={VIEW} />
      </Step>
      <Step n={6} title="Read the contract's decision (view_task)">
        <p>The policy contract is the source of truth for a task. Read it from a Concordium node (the public testnet gRPC): invoke <span className="hash">qhands_policy.view_task</span> on the instance the task lives on with the policy task id (shown on the task's proof page). The status must be <span className="hash">Released</span> for a paid task, <span className="hash">Refunded</span> for a refund. The contract moves no money; it decides, and the verifiers sign only after reading that decision.</p>
        <CopyBlock label="read view_task from the repo (policy task id 7 on the instance the task lives on)" text={VIEWTASK} />
        <p className="text-[13.5px]">Or the free verdict: <A to="/verdict" className="underline">/verdict</A> does these reads for you, and says what it could not check.</p>
      </Step>
    </div>
  );
}
