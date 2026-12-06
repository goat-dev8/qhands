import { PageHead, Tag } from '../components/ui';
import { Fold } from '../design/blocks';
import { ENFORCEMENT, ENFORCEMENT_NOTE } from '../lib/copy';

/** Short roadmap page. Nothing here is a claim about what runs today beyond the two sentences marked "built". */
export default function Roadmap() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHead title="Roadmap" lead="What comes after the testnet loop. Nothing in the loop depends on it." />
      <Fold defaultOpen title={<>Post-quantum second witness <Tag kind="neutral">roadmap</Tag></>}>
        <p>Live today: every hire request and every proof receipt is signed with Ed25519 and ML-DSA-65 together (checked in your browser; the ML-DSA key hash is on chain in the agent's registry metadata). Roadmap: anchoring through Concordium's PQC Attestation Layer when it ships (January 2027 on Concordium's roadmap). The chain itself does not check post-quantum signatures: account signatures on Concordium are Ed25519 today, so we never claim anything is quantum-safe on chain.</p>
        <p>Concordium accounts still sign with Ed25519 today, ours included, and the escrow keys are Ed25519. The module adds a second signature on QHands' own signed proofs and a signed daily history root; it does not change who can move money.</p>
      </Fold>
      <Fold defaultOpen title={<>Protocol-Level Locks <Tag kind="neutral">roadmap</Tag></>}>
        <p>{ENFORCEMENT} {ENFORCEMENT_NOTE}</p>
        <p>Simple locks are planned for mainnet on 27 January 2027, Enhanced locks for March 2027. The migration plan is in docs/PATH_TO_PRODUCTION.md.</p>
      </Fold>
    </div>
  );
}
