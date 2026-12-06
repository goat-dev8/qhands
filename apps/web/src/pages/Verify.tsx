import { PageHead } from '../components/ui';
import { VerifyContent } from '../components/VerifyContent';

export default function Verify() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Check it without us." lead="Six steps a judge can run without trusting this site. Every step is copyable. Testnet only; EUDemo is a test token." />
      <VerifyContent />
    </div>
  );
}
