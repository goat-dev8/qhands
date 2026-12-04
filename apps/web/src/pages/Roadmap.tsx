import { Card, Tag } from '../components/ui';

/** Short roadmap page. Nothing here is a claim about what runs today beyond the two sentences marked "built". */
export default function Roadmap() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-4xl font-bold sm:text-5xl">Roadmap.</h1>
        <p className="mt-2 text-lg text-muted">What comes after the testnet loop. No hire, accept or release step depends on anything on this page.</p>
      </div>
      <Card>
        <h2 className="font-display text-xl font-bold">Post-quantum second witness <Tag kind="neutral">roadmap</Tag></h2>
        <p className="mt-2 text-[15px]">PQ-ready: a hybrid ML-DSA / SLH-DSA second-witness module is built and tested. We will anchor through Concordium's PQC Attestation Layer when it ships (Concordium roadmap, January 2027).</p>
        <p className="mt-2 text-sm text-muted">Concordium accounts still sign with Ed25519 today, ours included, and the escrow keys are Ed25519. The module adds a second signature on QHands' own receipts and a signed daily history root; it does not change who can move money.</p>
      </Card>
      <Card>
        <h2 className="font-display text-xl font-bold">Protocol-Level Locks <Tag kind="neutral">roadmap</Tag></h2>
        <p className="mt-2 text-[15px]">The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.</p>
        <p className="mt-2 text-sm text-muted">Simple locks are planned for mainnet on 27 January 2027, Enhanced locks for March 2027. The migration plan is in docs/PATH_TO_PRODUCTION.md.</p>
      </Card>
    </div>
  );
}
