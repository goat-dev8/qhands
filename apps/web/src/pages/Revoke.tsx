import { PageHead } from '../components/ui';
import { RevokePanel } from '../components/RevokePanel';
import { A } from '../components/A';

export default function Revoke() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Revoke it. The payment stops." lead="The worker record expires on chain; the payment decision is refused with its named error; the record is restored and the same decision goes through. Real testnet transactions, TEAM DEMO worker." />
      <RevokePanel />
      <p className="text-sm text-muted">More refusals: <A to="/attack" className="underline">/attack</A>. The same-name pair: <A to="/impostor" className="underline">/impostor</A>.</p>
    </div>
  );
}
