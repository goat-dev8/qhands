import { Link } from 'react-router-dom';
import { Card, SectionTitle, Tag, TxLink } from './ui';

/** The two newest real runs on production (testnet), with what each one is and is not. Hashes are testnet transactions. */
export const REAL_RUNS = [
  {
    task: 'T-35c9f4f4d8', title: 'Self-custody v2: worker keys only in the worker browser, live phone photo, paid',
    what: 'The verified worker account made both of its escrow keys in its own browser (only public keys left it), accepted with the Concordium Browser Wallet holding 0 CCD, handed the camera step to a phone, and was paid 1.0 EUDemo. The release was signed by keys 1, 2, 3 and 4: worker, both verifiers and the worker\'s second key. Agent 1722 checked the photo against the capture link, the nonce word, the time window and the image before it was paid.',
    honest: 'The worker is the team\'s own V&A-recorded account, driven from the team box browser; the photo came from the owner\'s phone. Not an outside user.',
    tag: 'custody v2 · self-custody · real wallet',
    txs: [['submit proof', '598e22b977404ffa925cc751202f8fa000b8be61f0304232e770c383d5f1ec7c'], ['release', 'baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310'], ['anchor', 'e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16']] as [string, string][],
  },
  {
    task: 'T-2fd68914ac', title: 'Wallet worker, live phone photo, paid',
    what: 'The Verify & Access recorded Browser Wallet worker took the task, handed the camera step to a separate phone with a signed one-time link, took the photo live, and was paid 1.0 EUDemo.',
    honest: 'Team identity (not an outside user). Custody v1: 4 keys, threshold 3, because the task was posted before custody v2 went live.',
    tag: 'custody v1 · real wallet',
    txs: [['submit proof', 'c5845cf5641e7603ce77ed617ee91ae3490322f386a2eb482d4e6aa9c3dc4aed'], ['release', '25289caf621d43d3ffff2c31000f03bd24cc4e065b1b2959ff6708f4f4918da8'], ['anchor', 'a487bca5e77ffeaf08173d87f157bad24879882e77e451f5b85d816d900234b4']] as [string, string][],
  },
  {
    task: 'T-c0d664a29a', title: 'Custody v2 on the hosted service',
    what: 'A hosted run with the 5-key escrow: release signed by keys 1, 2, 3 and 4 (worker, verifier A, verifier B, worker B), threshold 4; the team keys alone are below the threshold.',
    honest: 'TEAM DEMO worker without a wallet (labelled DEV_DEMO record).',
    tag: 'custody v2 · 5 keys / 4',
    txs: [['fund', 'bda1266b45ee3579d317a9c6f383beedc93e3ed4361badb1e16b8352d46aad85'], ['release', '7748bacc3ea0c3f36f7c13d02279911ef9609056f8bacee4bd9e98d682766384'], ['anchor', 'b1078c68e199b1705da519b48f9efa38bdf86aad071860eced826ca9882be2d4']] as [string, string][],
  },
];

export function RealRuns({ compact = false }: { compact?: boolean }) {
  if (compact) return (
    <div aria-label="Real runs" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-line bg-raise px-4 py-3 text-sm">
      <span className="font-semibold">Real runs on testnet:</span>
      {REAL_RUNS.map(r => (
        <span key={r.task}><Link to={`/proof/${r.task}`} className="font-semibold underline">{r.task}</Link> <span className="text-muted">{r.title.toLowerCase()} ({r.tag})</span></span>
      ))}
    </div>
  );
  return (
    <Card className="!border-signal/60">
      <SectionTitle aside={<Tag kind="pass">Real runs · testnet</Tag>}>Start here: three real runs</SectionTitle>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {REAL_RUNS.map(r => (
          <div key={r.task} className="rounded-xl border border-line p-3 text-sm">
            <p className="font-semibold"><Link to={`/proof/${r.task}`} className="underline">{r.task}</Link> · {r.title}</p>
            <p className="mt-1 text-xs text-muted">{r.tag}</p>
            <p className="mt-2">{r.what}</p>
            <ul className="mt-2 space-y-1">{r.txs.map(([l, h]) => <li key={h}>{l} <TxLink hash={h} label={`${h.slice(0, 10)}…`} /></li>)}</ul>
            <p className="mt-2 text-muted"><strong>What this is not.</strong> {r.honest}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}
