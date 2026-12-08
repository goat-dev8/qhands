import { OwnerProofCard } from '../components/OwnerProofCard';
import { StatusBlock } from '../components/ux/StatusBlock';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, plain } from '../lib/api';
import { EvidenceSchema } from '../lib/types';
import { plainCopy } from '../lib/copy';
import { Card, Check, ErrorBox, PageHead, Sk, Source, Tag, TxLink, SectionTitle } from '../components/ui';
import { Fold, Tabs, ThreeFacts } from '../design/blocks';
import { WalletRun } from '../components/WalletRun';
import { ENFORCEMENT, ENFORCEMENT_NOTE } from '../lib/copy';
import { RecordedA2a } from '../components/RecordedA2a';
import { RealRuns } from '../components/RealRuns';
import { JudgesFunnel } from '../components/JudgesFunnel';
import { useDemoStatus } from '../lib/live';

/** Parses the generated markdown table from the README, so this page shows exactly what the README says. */
export function parseProvenTable(md: string): { head: string[]; rows: string[][] } | null {
  const lines = md.split('\n').filter(l => l.trim().startsWith('|'));
  if (lines.length < 3) return null;
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  return { head: cells(lines[0]), rows: lines.slice(2).map(cells) };
}
const LINK = /\[([^\]]+)\]\((https:\/\/ccdexplorer\.io\/testnet\/transaction\/[0-9a-f]{64})\)/g;
function Cell({ text }: { text: string }) {
  const parts: (string | { l: string; h: string })[] = []; let last = 0; let m: RegExpExecArray | null; LINK.lastIndex = 0;
  const t = plainCopy(text).replace(/<br>/g, '\n');
  while ((m = LINK.exec(t))) { parts.push(t.slice(last, m.index)); parts.push({ l: m[1], h: m[2].slice(-64) }); last = m.index + m[0].length; }
  parts.push(t.slice(last));
  return <>{parts.map((p, i) => (typeof p === 'string' ? <span key={i} className="whitespace-pre-line">{p}</span> : <span key={i} className="mr-2 inline-block"><TxLink hash={p.h} label={p.l} /></span>))}</>;
}

const REAL = [
  'Concordium testnet transactions: escrow account creation (custody v3 for new tasks: 4 keys, threshold 4, no hirer key, the team holds the two verifier keys; custody v2: 5 keys, threshold 4; v1: 4 keys, threshold 3), EUDemo funding and release, daily history-root anchors (QH1R). Hashes link to the explorer.',
  'A real Concordium Browser Wallet run on production: Verify & Access V1 request, audit anchor, record_worker and a wallet-signed sponsored accept (the first card on this page, every hash links to the explorer).',
  'The qhands_policy contract on testnet: new tasks run on <13232,0> with one policy instance per task; older tasks stay on <13225,0>. Deploy transactions are in the README.',
  'The CIS-8004 registry read for the agent badge (token, owner, card hash, age), read live.',
  'Node rejections of single keys and pairs (the /attack dry runs ask the real node).',
  'Signed proofs and encrypted photos, verified in your browser.',
];
const TEST = [
  'EUDemo is a test wage token. CCD, EUDemo and every account here are testnet. No mainnet, no real funds.',
  'The no-wallet demo uses labelled TEAM DEMO worker records, which are not identity verification. Verify & Access V1 has run live three times through a Browser Wallet on team test accounts made from the team\'s own test identities, each with a request and an audit anchor on chain: the worker (first card), the agent owner and the business behind the owner (test issuer). No outside worker has verified yet. On testnet, Concordium provides Test IDP (Business) for company identities (Concordium team guidance, 3 Dec 2026). On mainnet the same flow uses Global FinReg. The business legal name is test data.',
  'The live-camera proof was not done on the first wallet task T-6b49fdfa8c (its wage stays in escrow until the refund path). It was done, with payout, on T-2fd68914ac by the same V&A-recorded worker (team identity, custody v1, photo on a separate phone).',
  'TEAM DEMO accounts (agent, worker, sponsor) are run by the team. There are no outside users yet and none are claimed.',
  'The Try page and the demo task use a fixed fixture photo and a fixed test place in the loop run; the worker app uses your real camera and location.',
  'Verifier private keys live in a separate verifier process, encrypted at rest with AES-256-GCM. On the hosted deployment the key-encryption key is the secret environment variable VERIFIER_KEK of the verifier service and the encrypted key file is stored in Postgres; whoever holds both (the operator) can decrypt it; there is no HSM. Only a local run without VERIFIER_KEK derives the key from the team seed.',
  'The agent gate needs a valid registry badge, a signed proof that the caller controls the token. The QHands agent is token 1716 with a valid badge; the integrated loop has run on chain on TEAM DEMO accounts only. There are no outside users.',
  'Photos are a signal, not a certainty: per-task wage cap and a dispute path exist. No C2PA provenance yet.',
];

export default function Judges() {
  const demo = useDemoStatus();
  const q = useQuery({ queryKey: ['evidence'], retry: 0, queryFn: () => api('/evidence/latest', EvidenceSchema) });
  const e = q.data; const table = e?.readmeProven ? parseProvenTable(e.readmeProven) : null;
  const steps: [string, string, React.ReactNode][] = [
    ['Run the full loop without a wallet', '/try', <>Five steps to watch. The run logs 11 actions (transactions and chain reads), each transaction linked to the explorer, on labelled TEAM DEMO accounts. </>],
    ['Try to break the escrow', '/attack', <>Run all now: 45 network checks (every 1-, 2- and 3-key subset of the custody v3 escrow, the missing hirer key, the team-alone and redirected-refund attempts, plus every key and pair of the v1 and v2 escrows) are refused by the node; 6 local checks run API code. No funds move.</>],
    ['Open the evidence run', '', e ? <>Newest run of {(e.startedAt ?? '').slice(0, 10)}: {e.probes.filter(p => p.status === 'pass').length}/{e.probes.length} probes pass, {e.txCount} transactions, every hash links to the explorer.</> : <>Reading the evidence…</>],
    ['Check a real proof in your browser', '/try', <>Run /try, then open its proof page (or any finished task): both signatures, the hash and the on-chain anchor are rechecked in the tab.</>],
    ['Read the roadmap', '/roadmap', <>Protocol-Level Locks and the post-quantum second witness, both clearly marked as not live.</>],
    ['Open a sample EU AI Act Art. 12 record', '', <>A read-only, public sample of the task log an agent operator gets (ids, hashes, transactions, no personal data) for a real demo task: <a className="underline" href="/records/art12-sample-T-f73e0c2780.json" target="_blank" rel="noreferrer">art12-sample-T-f73e0c2780.json</a>. The live route <span className="hash">GET /records/:taskId/art12.json</span> needs the agent key.</>],
    ["Read who's behind an agent", '/w', <>Open a task, tap "Who's behind this agent": badge, owner, card hash, age, all read live.</>],
  ];
  const sum: [string, string, string][] = [
    ["Run the loop", "/try", "Five steps on testnet; 11 logged actions, every transaction linked."],
    ["Break the wage", "/attack", "Every one or two keys is refused by the node. No funds move."],
    ["Check a proof", "/proof", "Both signatures and the anchor are rechecked in your tab."],
    ["Ask before paying", "/verdict", "A free PAY, HOLD or BLOCK from real checks."],
    ["Read the limits", "/roadmap", "What is test and what is not live yet, in plain words."],
  ];
  const checklist = <Card>
    <SectionTitle>The checklist</SectionTitle>
    <ol className="space-y-3">{steps.map(([t, to, d], i) => (
      <li key={t} className="flex gap-3"><span aria-hidden className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-signal text-[13px] font-bold text-signal">{i + 1}</span>
        <div>{to ? <Link to={to} className="font-semibold underline">{t}</Link> : <span className="font-semibold">{t}</span>}<p className="text-[15px] text-muted">{d}</p></div></li>))}</ol>
  </Card>;
  const evidence = <Card>
    <SectionTitle aside={e ? <Source kind="recorded" title="Read from the evidence file on the server; the run happened earlier" /> : undefined}>Evidence</SectionTitle>
    {q.isLoading && <Sk className="h-40 w-full" />}
    {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
    {e && <>
      <p className="text-[15px]">Source: the newest evidence run on the server ({e.network}, started {e.startedAt}). {e.aborted.length > 0 && <>Aborted early runs kept, with real transactions: {e.aborted.join(", ")}.</>}</p>
      {table ? (
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-[15px]"><thead><tr>{table.head.map(h => <th key={h} className="border-b border-line py-2 pr-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{table.rows.map(r => <tr key={r[0]} className="align-top">{r.map((c, i) => <td key={i} className="border-b border-line py-2 pr-3">{i === 1 ? <Tag kind={c === "PASS" ? "pass" : "fail"}>{c}</Tag> : <Cell text={c} />}</td>)}</tr>)}</tbody></table></div>
      ) : <ul className="mt-3 space-y-2">{e.probes.map(p => <li key={p.id} className="text-[15px]"><Tag kind={p.status === "pass" ? "pass" : "fail"}>{p.id} {p.status}</Tag> {plainCopy(p.title)} <span className="num text-muted">({p.checks.pass}/{p.checks.total})</span> <span className="ml-1">{p.txs.map(t => <span key={t.hash} className="mr-2"><TxLink hash={t.hash} label={t.hash.slice(0, 10) + "…"} /></span>)}</span></li>)}</ul>}
      <p className="mt-2 text-[13px] text-muted">{table ? "This table is the README What is proven block, generated from the evidence file." : "README table not available on this server; probes are read from the evidence file directly."}</p>
    </>}
  </Card>;
  const hosting = <Card>
    <SectionTitle aside={<Tag kind="testnet">Testnet · free tier · may cold-start</Tag>}>Hosting and what each service can do</SectionTitle>
    <ul className="space-y-2 text-[15px]">
      <li><strong>Services.</strong> This site is static on Vercel and proxies <span className="hash">/api</span> to three Render free services: the API with the MCP endpoint (<span className="hash">qhands-api</span>), the verifier (<span className="hash">qhands-verifier</span>, its own keys) and the escrow factory (<span className="hash">qhands-factory</span>). They sleep when idle, so the first request after a pause can take about a minute.</li>
      <li><strong>Limits.</strong> The public demo runs at most {demo.data?.limit.perDay ?? "a fixed number of"} times a day, read from the API (each run uses one of the escrow credential slots of the team identity); the agent-to-agent demo at most 40. The factory creates at most 40 escrows a day and uses credential indexes only up to 180 of 200.</li>
      <li><strong>State.</strong> Task book, signing and history keys and rate limits live in a free Render Postgres, encrypted per file. <strong>That free database expires on 2027-01-03</strong>; after that date the hosted demo loses its state and has to be recreated. Recorded evidence and on-chain transactions stay valid.</li>
      <li><strong>Where the secrets are.</strong> The seed is never uploaded. The API holds role keys only. The verifier holds its own three keys in a separate service. Identity secrets (inputs for deploying a credential) sit on one isolated testnet service, the factory: <strong>a leak allows creating testnet accounts on that identity, not moving funds.</strong> The factory has one endpoint, accepts only HMAC-signed requests from the API (60 s window, each nonce once), and never signs or sends a transaction.</li>
    </ul>
  </Card>;
  const who = <Card>
    <SectionTitle aside={<Tag kind="neutral">roadmap</Tag>}>Who can move the wage</SectionTitle>
    <p className="text-[15px]">{ENFORCEMENT} {ENFORCEMENT_NOTE}</p>
    <p className="mt-2 text-[15px] text-muted">Post-quantum signing, exactly: Live today: every hire request and every proof receipt is signed with Ed25519 and ML-DSA-65 together (checked in your browser; the ML-DSA key hash is on chain in the agent registry metadata). Roadmap: anchoring through Concordium PQC Attestation Layer when it ships (January 2027 on Concordium roadmap). The chain itself does not check post-quantum signatures: account signatures on Concordium are Ed25519 today, so we never claim anything is quantum-safe on chain. See <Link className="underline" to="/roadmap">/roadmap</Link>.</p>
  </Card>;
  const runIt = <Card>
    <SectionTitle aside={<Tag kind="neutral">testnet</Tag>}>Run the agent side yourself</SectionTitle>
    <p className="text-[15px]">1. Add the hosted MCP server to any MCP client (streamable HTTP). It acts as QHands agent 1716 on testnet.</p>
    <pre className="hash mt-2 overflow-x-auto whitespace-pre-wrap text-[13px]">{`{ "mcpServers": { "qhands": { "url": "https://qhands-api.onrender.com/mcp" } } }`}</pre>
    <p className="mt-3 text-[15px]">2. Ask your agent: <em>"Use hire_agent: endpoint https://qhands-api.onrender.com/x402/worker, worker_token 1722, document_url https://qhands.vercel.app/.well-known/agent-card.json, expected_sha256 = the sha256 of that file, max_price_eudemo 0.2."</em> It checks the worker badge and card, pays 0.1 EUDemo over x402 with a QHX1 task memo, and returns the ccdexplorer link and a signed result.</p>
    <p className="mt-3 text-[15px]">3. Or call hire_human for a real-world task; workers see it at <Link className="underline" to="/w">/w</Link>.</p>
    <p className="mt-3 text-[15px]">4. See the 402 challenge of the QHands paid service (paid to the 1716 wallet) without paying:</p>
    <pre className="hash mt-2 overflow-x-auto whitespace-pre-wrap text-[13px]">{`curl -i -X POST https://qhands-api.onrender.com/x402/agent/verify-document-hash \\
  -H 'content-type: application/json' \\
  -d '{"url":"https://qhands.vercel.app/","expectedSha256":"${"0".repeat(64)}"}'`}</pre>
    <p className="mt-2 text-[15px] text-muted">The first request after a pause can take about a minute (free hosting wakes up). Test tokens only.</p>
  </Card>;
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <PageHead title="For judges: five stops" lead="Every line opens something you can recheck." />
      <ol className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-card">
        {sum.map(([t, to, d], i) => <li key={t}><Link to={to} className="lift flex min-h-16 items-center gap-4 px-5 py-3 hover:bg-raise"><span aria-hidden className="num grid size-9 shrink-0 place-items-center rounded-full border-2 border-signal font-bold text-signal">{i + 1}</span><span className="min-w-0 flex-1"><span className="block font-display text-[19px] font-bold">{t}</span><span className="block text-[15px] text-muted">{d}</span></span><span aria-hidden className="text-signal">→</span></Link></li>)}
      </ol>
      <StatusBlock cta="rerun all live on /attack" />
      <div className="[&_[role=tablist]]:flex-wrap" data-testid="judge-tabs"><Tabs label="Judge details" tabs={[
        { id: "runs", label: "Real runs", body: <div className="space-y-5"><RealRuns /><WalletRun /><OwnerProofCard token="1716" /><RecordedA2a heading="Agent-to-agent payments and the consent anchor" />{evidence}<Fold title="All evidence"><div data-testid="all-evidence"><JudgesFunnel /></div></Fold></div> },
        { id: "attacks", label: "Attacks", body: <div className="space-y-5"><ThreeFacts />{checklist}<Link to="/attack" className="inline-flex min-h-12 items-center font-semibold underline">Open the break-it panel →</Link></div> },
        { id: "custody", label: "Custody", body: <div className="space-y-5">{who}{hosting}{runIt}</div> },
        { id: "test", label: "What is test", body: <div className="grid gap-5 md:grid-cols-2"><Card><h2 className="headline text-[24px]">What is real</h2><ul className="mt-3 space-y-2">{REAL.map(x => <Check key={x} ok>{x}</Check>)}</ul></Card><Card><h2 className="headline text-[24px]">What is test</h2><ul className="mt-3 space-y-2">{TEST.map(x => <Check key={x} ok={null}>{x}</Check>)}</ul></Card></div> },
      ]} /></div>
    </div>
  );
}
