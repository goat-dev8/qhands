import { PageHead } from '../components/ui';
import { IntegrationMap } from '../components/IntegrationMap';

export default function Integration() {
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHead title="Every part carries weight." lead="Each Concordium component, where QHands cannot work without it, the live proof, and what breaks if it is removed." />
      <IntegrationMap />
    </div>
  );
}
