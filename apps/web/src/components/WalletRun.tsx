import { Link } from 'react-router-dom';
import { Card, Mono, SectionTitle, Tag, TxLink } from './ui';
import { WALLET_RUN } from '../lib/walletRun';

/** The real Browser Wallet run, with what it is and what it is not. Shown on /judges and on the proof page of its task. */
export function WalletRun({ compact = false }: { compact?: boolean }) {
  return (
    <Card className="!border-signal/60" >
      <SectionTitle aside={<Tag kind="pass">Real wallet run · testnet</Tag>}>Verify &amp; Access with a real Browser Wallet</SectionTitle>
      <p className="text-sm">On production, a worker proved age 18+ and country of residence from the Concordium Browser Wallet, the verifier checked the presentation, the contract recorded the worker, and the worker then accepted the task by signing in the wallet. The wage was locked in escrow on task <Link className="font-semibold underline" to={`/proof/${WALLET_RUN.taskId}`}>{WALLET_RUN.taskId}</Link>.</p>
      <ol className="mt-3 space-y-2">
        {WALLET_RUN.steps.map((s, i) => (
          <li key={s.key} className="flex gap-3 text-sm"><span aria-hidden className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-signal text-[13px] font-bold text-signal">{i + 1}</span>
            <div className="min-w-0"><span className="font-semibold">{s.label}</span> <TxLink hash={s.hash} label={`${s.hash.slice(0, 10)}…`} />{!compact && <p className="text-muted">{s.note}</p>}</div></li>
        ))}
      </ol>
      <p className="mt-3 text-sm">Worker account <Mono>{WALLET_RUN.worker}</Mono></p>
      <p className="mt-3 rounded-xl border border-line bg-raise p-3 text-sm"><strong>What this is not.</strong> The worker is a <strong>TEAM DEMO account</strong> made from the team's own test identity, so this is not an outside user. The live-camera proof step was <strong>not done</strong> on this task: no photo was sent and no wage was paid out here. The same worker did the camera proof and was paid on <a className="underline" href="/proof/T-2fd68914ac">T-2fd68914ac</a>.</p>
    </Card>
  );
}
