import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { plain } from '../lib/api';
import { plainCopy } from '../lib/copy';
import { checkReceipt, compareHash } from '../lib/receipt';
import { Card, Check, ErrorBox, Mono, PageHead, SectionTitle, Sk, Source, Tag, TxLink } from '../components/ui';
import { Knot } from '../design/Knot';
import { knotFactsFromProof } from '../design/live';
import { Fold, RealVsTest, Tabs } from '../design/blocks';
import { useProofFields } from '../lib/proofFields';
import { short, EXPLORER_ACCOUNT } from '../lib/format';
import { WalletRun } from '../components/WalletRun';
import { RealRunNote } from '../components/RealRuns';
import { WALLET_RUN } from '../lib/walletRun';
import { PolicyTxs } from '../components/PolicyTxs';
import { CaptureInfoCard } from '../components/CaptureInfoCard';
import { BothDirections } from '../components/BothDirections';
import { STUCK_LABELS, honestStatus } from '../lib/labels';

const PTP_21 = 'https://github.com/goat-dev8/qhands/blob/main/docs/PATH_TO_PRODUCTION.md#21-field-by-field-mapping-for-simple-pll';

/** Who decided and who can move the money: the verifier account that attested, and the escrow's key rule. */
export function DecidedBy({ account, v3 }: { account?: string | null; v3: boolean }) {
  return (
    <p className="rounded-xl border border-line bg-card p-3 text-[15px]" data-testid="decided-by">
      Decided by verifier account {account ? <a className="hash underline" href={EXPLORER_ACCOUNT(account)} target="_blank" rel="noreferrer">{short(account, 8, 6)} ↗</a> : <span className="text-muted">(not read right now)</span>} (team-run). {v3 ? 'Money moves only with all 4 keys.' : 'Money moves only with 4 keys of the escrow.'}{' '}
      <a className="underline" href={PTP_21} target="_blank" rel="noreferrer">Path to production, 2.1 ↗</a>
    </p>
  );
}

export default function Proof() {
  const { taskId = '' } = useParams();
  const { q, fields, workerAccount } = useProofFields(taskId);
  const p = q.data;
  const env = p?.receipt?.envelope;
  const rc = useMemo(() => (env ? checkReceipt(env, { pinnedPqKeyHash: p.receipt.pqKeyHashPinned, recordedHash: p.hashes.receiptSha256, anchoredData: p.hashes.anchoredData }) : null), [env, p]);
  const [probe, setProbe] = useState(''); const cmp = probe ? compareHash(probe, p?.hashes?.anchoredData) : null;
  const chain = p?.chain ?? {};
  // custody v2 releases are signed by keys 1,2,3,4 (5-key escrow); older tasks by 1,2,3. Before a release, new tasks are v2.
  const relKeys: number[] | undefined = chain.releaseSignerSet?.senderKeyIndexes ?? p?.signerSets?.release ?? undefined;
  const v3 = relKeys ? relKeys.includes(0) : (p?.custody?.version ?? 3) === 3; // v3 release is signed by keys 0,1,2,3 (4 keys, no hirer key)
  const v2 = !v3 && (relKeys ? relKeys.includes(4) : (p?.custody?.version ?? 2) === 2);
  const rel = p?.txs?.release?.hash as string | undefined; const refunded = !!p?.txs?.refund && !rel;
  // the refund was attested on chain but the transfer back has not landed yet
  const refundDecided = !rel && !refunded && (p?.refundState === "decided" || p?.refundState === "blocked");
  const kf = knotFactsFromProof(p);
  const refundTx = p?.txs?.refund?.hash as string | undefined;
  const refundKeys: number[] | undefined = chain.refundSignerSet?.senderKeyIndexes ?? (refunded ? p?.signerSets?.release ?? undefined : undefined);
  const row = (k: string, v: React.ReactNode) => <div className="flex items-baseline justify-between gap-4 border-t border-line py-2.5 first:border-t-0"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right font-semibold">{v}</dd></div>;
  const detail = !p ? null : [
    { id: "who", label: "Who", body: <div className="space-y-4">{p.policy?.decision && <DecidedBy account={p.policy.decidedBy} v3={v3} />}{taskId && <BothDirections taskId={taskId} />}<CaptureInfoCard taskId={taskId} /></div> },
    { id: "chain", label: "Chain", body: <div className="grid gap-5 lg:grid-cols-2">
      <Card><SectionTitle aside={<Source />}>The task</SectionTitle><p>Status <Tag kind={p.status === "released" || p.status === "refunded" ? "pass" : "neutral"}>{p.status}</Tag> · agent #{p.agentToken} · wage {p.wage}</p><p className="mt-1 text-[15px] text-muted">{p.escrow.design}</p><p className="mt-2">Worker <Mono>{workerAccount ?? "nobody has accepted yet"}</Mono></p><p className="mt-1">Escrow <Mono>{p.escrow.account ?? "not created yet"}</Mono></p></Card>
      {p.policy && <PolicyTxs policy={p.policy} refunded={refunded} />}
      <Card><SectionTitle>Transactions and signer sets</SectionTitle>
        <ul className="space-y-2">{(["deploy", "fund", "release", "refund", "anchor"] as const).filter(k => p.txs[k]).map(k => <li key={k} className="flex flex-wrap items-center gap-2"><span className="w-16 font-medium">{k}</span><TxLink hash={p.txs[k].hash} label={short(p.txs[k].hash, 12, 8)} /></li>)}</ul>
        {chain.releaseSignerSet && <p className="mt-3">Release signed by key indexes <strong className="num">{chain.releaseSignerSet.senderKeyIndexes.join(", ")}</strong>, sponsor key {chain.releaseSignerSet.sponsorKeyIndexes.join(", ")} <Source title="Read from the chain block for this transaction" /></p>}
        {chain.refundSignerSet && <p className="mt-3">Refund signed by key indexes <strong className="num">{chain.refundSignerSet.senderKeyIndexes.join(", ")}</strong>, sponsor key {chain.refundSignerSet.sponsorKeyIndexes.join(", ")} <Source title="Read from the chain block for this transaction" /></p>}
        {p.signerSets?.release && !chain.releaseSignerSet && !chain.refundSignerSet && <p className="mt-3 text-muted">Signer set recorded by the service: {p.signerSets.release.join(", ")} (the chain read is unavailable).</p>}
      </Card></div> },
    { id: "receipt", label: "Signed proof", body: <div className="grid gap-5 lg:grid-cols-2">
      <Card><SectionTitle aside={<Tag kind="neutral">checked in your browser</Tag>}>Signatures and anchor</SectionTitle>
        {!env && <p className="text-muted">{refunded ? "No signed proof: no photo came by the deadline, so the wage went back to the account that funded the escrow." : "No signed proof yet: it is issued when the wage is released."}</p>}
        {rc && <ul className="space-y-2">
          <Check ok={rc.verdict.ed25519}>Ed25519 signature {rc.verdict.ed25519 ? "valid" : "INVALID"}</Check>
          <Check ok={rc.verdict.mldsa65}>ML-DSA-65 second-witness signature {rc.verdict.mldsa65 ? "valid" : "INVALID"}, key pinned to <Mono>{short(p.receipt.pqKeyHashPinned, 8, 6)}</Mono></Check>
          <Check ok={rc.hashMatchesRecorded}>Envelope hash recomputed here equals the recorded hash <Mono>{short(rc.recomputedHash, 10, 6)}</Mono></Check>
          <Check ok={rc.matchesAnchor}>"HND1" + that hash equals the data anchored on chain {chain.anchor && <Source title="Anchor read back from the chain by the API" />}</Check>
          <Check ok={chain.bogusHashControl ? chain.bogusHashControl.pass : !rc.bogus.matches}>Control: a random hash does <strong>not</strong> match the anchor</Check></ul>}
        <div className="mt-4"><label htmlFor="bogus" className="font-medium">Paste any hash to test it against the anchor</label>
          <input id="bogus" value={probe} onChange={e => setProbe(e.target.value)} placeholder="64 hex characters" className="hash mt-1 min-h-11 w-full rounded-xl border border-control bg-card px-3 text-sm" />
          {cmp && <p role="status" className="mt-1">{cmp.matches === null ? "Not a 64-character hex hash." : cmp.matches ? <Tag kind="pass">matches the anchor</Tag> : <Tag kind="fail">does NOT match the anchor</Tag>}</p>}</div></Card>
      <Card><SectionTitle>Hashes</SectionTitle><dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-muted">Photo (plain)</dt><dd><Mono>{p.hashes.proofPlaintextSha256 ?? "none"}</Mono></dd>
        <dt className="text-muted">Photo (sealed)</dt><dd><Mono>{p.hashes.proofCiphertextSha256 ?? "none"}</Mono></dd>
        <dt className="text-muted">Proof hash</dt><dd><Mono>{p.hashes.receiptSha256 ?? "none"}</Mono></dd>
        <dt className="text-muted">Anchored</dt><dd><Mono>{p.hashes.anchoredData ?? "none"}</Mono></dd></dl></Card></div> },
    { id: "identity", label: "Identity at release", body: p.identityAtRelease ? <Card><p data-testid="identity-at-release"><strong>Re-checked at payment time:</strong> {p.identityAtRelease.ok ? <>the worker record on the policy contract still held (residence {p.identityAtRelease.residence}, valid to {String(p.identityAtRelease.expires).slice(0, 10)}, {p.identityAtRelease.record})</> : <>refused: {p.identityAtRelease.reason}</>}, read {String(p.identityAtRelease.at).slice(0, 19).replace("T", " ")} UTC.</p>{p.identityAtRelease.vaaTxOnChain && <p className="mt-2 text-muted">The Verify &amp; Access audit transaction was read again: {p.identityAtRelease.vaaTxOnChain}.</p>}</Card> : <p className="text-muted">No identity re-check is recorded for this task yet.</p> },
    { id: "limits", label: "Limits", body: <div className="space-y-3"><RealVsTest v3={v3} /><Fold title="Sealed photo and limits"><p>{p.sealed}</p><ul className="list-disc space-y-1 pl-5">{(p.limits as string[]).map(l => <li key={l}>{plainCopy(l)}</li>)}</ul></Fold></div> },
  ];
  return (
    <div className="space-y-8">
      <PageHead title={<>Proof <span className="hash text-[20px] font-medium tracking-normal text-muted sm:text-[26px]">{taskId}</span></>} lead="Public and checkable by anyone. Signatures are verified in this browser." />
      <RealRunWrap taskId={taskId} />
      {STUCK_LABELS[taskId] && <div role="note" className="rounded-xl border border-amber-text/40 bg-amber-tint p-3 text-[15px] text-amber-text" data-testid="stuck-label">{STUCK_LABELS[taskId]}</div>}
      {p && p.status !== "released" && p.status !== "refunded" && !refundDecided && !STUCK_LABELS[taskId] && p.deadline && Date.parse(p.deadline) < Date.now() && <div role="note" className="rounded-xl border border-amber-text/40 bg-amber-tint p-3 text-[15px] text-amber-text">{honestStatus({ id: taskId, status: p.status, deadline: p.deadline })}. This task is past its deadline and is not active.</div>}
      {q.isLoading && <div className="space-y-3" role="status"><p className="text-muted">Reading this proof from the API and re-reading its transactions on the Concordium testnet node…</p><Sk className="h-[420px] w-full rounded-3xl" /></div>}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      {p && (<>
        <section aria-label="Summary" className="grid items-center gap-8 rounded-3xl border border-line bg-card p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12">
          <div className="mx-auto w-full max-w-[480px]"><Knot {...kf} state={refunded ? "refunded" : rel ? "released" : "waiting"} releaseTx={rel} /></div>
          <div>
            <p className="font-display text-[34px] font-extrabold leading-none sm:text-[44px]">{rel ? "Released." : refunded ? "Refunded." : refundDecided ? "Refund decided." : p.txs?.fund ? "Wage locked." : "Waiting for the wage."}</p>
            {refundDecided && <p className="mt-3 text-[15px] text-muted" data-testid="refund-decided">The contract has recorded the no-show refund. The wage is still in the escrow until the transfer back lands.</p>}
            <dl className="mt-5">
              {row("Wage", fields?.wage ?? p.wage)}
              {row("Worker", workerAccount ? <Mono>{short(workerAccount, 8, 6)}</Mono> : "nobody yet")}
              {refunded ? <>
                {row("Refund", refundTx ? <TxLink hash={refundTx} label={short(refundTx, 8, 6)} /> : "recorded")}
                {p.policy?.memo && row("Refund memo", <Mono>{p.policy.memo}</Mono>)}
                {row("Signer set", refundKeys ? <span data-testid="refund-signers">keys <span className="num">{refundKeys.join(", ")}</span>{v3 ? " of 4, no hirer key" : ""}</span> : "not read")}
              </> : <>
                {row("Release", rel ? <TxLink hash={rel} /> : "not yet")}
                {row("Anchor", p.txs?.anchor ? <TxLink hash={p.txs.anchor.hash} /> : "not yet")}
                {row("Signed proof", rc ? (rc.verdict.ok ? <Tag kind="pass">valid</Tag> : <Tag kind="fail">fails</Tag>) : "none yet")}
              </>}
            </dl>
            <p className="mt-4 flex flex-wrap items-center gap-3 text-[14.5px] text-muted">{fields && <Tag kind="neutral">checked in your browser</Tag>}<Link className="font-semibold text-ink underline decoration-signal underline-offset-4" to={`/verdict?task=${taskId}`}>Would you pay? Open the verdict →</Link></p>
          </div>
        </section>
        {taskId === WALLET_RUN.taskId && <WalletRun compact />}
        <Tabs label="Proof details" tabs={detail!} />
      </>)}
    </div>
  );
}

/** The real-run note is long: it lives in a fold, with the verdict word in its title. */
function RealRunWrap({ taskId }: { taskId: string }) {
  return <RealRunNote taskId={taskId} />;
}
