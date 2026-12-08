import { PageHead } from '../components/ui';
import { RevokePanel } from '../components/RevokePanel';
import { A } from '../components/A';

export default function Revoke() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Revocation, replayed from chain" lead="A recorded testnet run: a TEAM DEMO worker record was expired on chain, the payment decision was refused, the record was restored and the same call passed. Every step links to its transaction." />
      <RevokePanel />
      <p className="text-[15px] text-muted">More refusals: <A to="/attack" className="underline">/attack</A>. The same-name pair: <A to="/impostor" className="underline">/impostor</A>.</p>
    </div>
  );
}
