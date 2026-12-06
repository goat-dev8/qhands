import { PageHead } from '../components/ui';
import { RevokePanel } from '../components/RevokePanel';
import { A } from '../components/A';

export default function Revoke() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Revoke it. The payment stops." lead="Expire the worker record on chain, watch the payment refuse, restore it, watch it pass. Testnet, TEAM DEMO worker." />
      <RevokePanel />
      <p className="text-[15px] text-muted">More refusals: <A to="/attack" className="underline">/attack</A>. The same-name pair: <A to="/impostor" className="underline">/impostor</A>.</p>
    </div>
  );
}
