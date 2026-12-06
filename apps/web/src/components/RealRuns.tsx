import { Link } from 'react-router-dom';
import { Card, SectionTitle, Tag, TxLink } from './ui';

/** The newest real runs on production (testnet), with what each one is and is not. Hashes are testnet transactions. */
export const REAL_RUNS = [
  {
    task: 'T-5fefb6d5fb', title: 'Custody v3: no hirer key on the escrow, released through two separate verifier services',
    what: 'A hosted run on the custody v3 escrow: 4 keys (worker, worker B, verifier A, verifier B), threshold 4, and no hirer key. The release was signed by keys 0, 1, 2 and 3; verifier A (Render) and verifier B (Vercel) each signed only after reading the contract decision. On the attack page the node refuses every 1-, 2- and 3-key subset of this escrow shape.',
    honest: 'TEAM DEMO worker without a wallet, so on this run the team held all four keys. It shows the escrow shape and the two-service path, not worker-side independence. Not an outside user.',
    tag: 'custody v3 · 4 keys / 4 · no hirer key',
    txs: [['fund', 'bfbaf11bed94d522fec7a7307c628c9f85133481c184d0f8fedd2b73b648721f'], ['release', '6e2c934dbdd56598286804ea5e68183ac7066d6c5394a33b5bf1f81bbd06314b'], ['anchor', 'a0b2fd195bc2c09d559f6a6825abc0255ef8c7323bd8191d4a549f96af4cb283']] as [string, string][],
  },
  {
    task: 'T-b09912dddb', title: 'Above the owner\'s cap, owner-signed consent, live phone photo, photo-content checks by agent 1722, paid 2 EUDemo',
    what: 'The hire paid 2.0 EUDemo, above agent 1716\'s 1.0 EUDemo cap, so the owner signed this exact hire in the Concordium Wallet first. The worker took the photo live on a phone with the one-time word written on paper. Before paying, agent 1716 bought the photo check from agent 1722 over x402: a vision model transcribed the handwriting and the server matched it to the issued word (pass), no earlier task used a near-identical picture, and no editing marker. Released with keys 1, 2, 3 and 4 and anchored.',
    honest: 'Team accounts on both sides (agent 1716, team worker) and the owner\'s phone. The first check of this task used an older reader that also saw the caption strip; the re-check linked here is the vision read of the paper. Not an outside user.',
    tag: 'custody v2 · consent above cap · x402 photo check',
    txs: [['fund', '9f66c83e7103df3d0bbdff893ee147abf98e3b7169b8d69f7072ac39f9c2db7e'], ['photo check paid to 1722 (x402)', 'bf5d5467d3bfe84f96c1f470939578669ea40878545eb3d97829deb2ab65f95e'], ['release', 'c5b7c9570c549b31ec317a232befad2b59d175fdd651e51eb3e5fba94a70106a'], ['anchor', '40e5cb79bc787ff4d169d607274b267d46b4f50f9d98527adf6ca58738452cdd']] as [string, string][],
  },
  {
    task: 'T-916f815e96', title: 'A photo that should fail: refused, 1722 not paid, wage still locked',
    what: 'A second task issued a new one-time word, but the paper in the photo still showed the old one. The photo-content check read the paper, found the wrong word and refused: agent 1722 was not paid and the wage was not released. The 1.0 EUDemo stays locked in the escrow until the deadline path returns it.',
    honest: 'A refusal has no payment transaction by design; the fund transaction shows the wage locked, and this proof page shows no release. Team accounts. An earlier reader had passed this photo by reading the caption strip: that hole is fixed and this refusal is the re-check.',
    tag: 'refused · not paid · wage locked',
    txs: [['fund (wage locked)', '0ca16ce24af6fc8b521dd4073e9d71313d02e6b081c6fb24e82b15e87bbb648f']] as [string, string][],
  },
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
      <SectionTitle aside={<Tag kind="pass">Real runs · testnet</Tag>}>Start here: {REAL_RUNS.length} real runs</SectionTitle>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {REAL_RUNS.map(r => (
          <div key={r.task} className="rounded-xl border border-line p-3 text-sm">
            <p className="font-semibold"><Link to={`/proof/${r.task}`} className="underline">{r.task}</Link> · {r.title}</p>
            <p className="mt-1 text-[13px] text-muted">{r.tag}</p>
            <p className="mt-2">{r.what}</p>
            <ul className="mt-2 space-y-1">{r.txs.map(([l, h]) => <li key={h}>{l} <TxLink hash={h} label={`${h.slice(0, 10)}…`} /></li>)}</ul>
            <p className="mt-2 text-muted"><strong>What this is not.</strong> {r.honest}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** On a proof page: what this real run is and is not, with its transactions, when the task is one of the runs above. */
export function RealRunNote({ taskId }: { taskId: string }) {
  const r = REAL_RUNS.find(x => x.task === taskId);
  if (!r) return null;
  return (
    <Card className="!border-signal/60" data-testid="real-run-note">
      <SectionTitle aside={<Tag kind="pass">Real run · testnet</Tag>}>{r.title}</SectionTitle>
      <p className="text-sm">{r.what}</p>
      <ul className="mt-2 space-y-1 text-sm">{r.txs.map(([l, h]) => <li key={h}>{l} <TxLink hash={h} label={`${h.slice(0, 10)}…`} /></li>)}</ul>
      <p className="mt-2 text-sm text-muted"><strong>What this is not.</strong> {r.honest}</p>
    </Card>
  );
}
