import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { plain } from '../lib/api';
import { plainCopy } from '../lib/copy';
import { checkReceipt, compareHash } from '../lib/receipt';
import { Card, Check, ErrorBox, Mono, PageHead, SectionTitle, Sk, Source, Tag, TxLink } from '../components/ui';
import { RingsArt, RingsFacts, type RingsStage } from '../components/QuorumRings';
import { useProofFields } from '../lib/proofFields';
import { short } from '../lib/format';
import { WalletRun } from '../components/WalletRun';
import { RealRunNote } from '../components/RealRuns';
import { WALLET_RUN } from '../lib/walletRun';
import { PolicyTxs } from '../components/PolicyTxs';
import { CaptureInfoCard } from '../components/CaptureInfoCard';
import { ENFORCEMENT, ENFORCEMENT_NOTE, ENFORCEMENT_V2, ENFORCEMENT_NOTE_V2 } from '../lib/copy';
import { BothDirections } from '../components/BothDirections';
import { STUCK_LABELS, honestStatus } from '../lib/labels';

export default function Proof() {
  const { taskId = '' } = useParams();
  const { q, fields, workerAccount } = useProofFields(taskId);
  const p = q.data;
  const stage: RingsStage = !p ? 0 : p.txs?.anchor ? 4 : p.txs?.release ? 3 : p.receipt?.envelope?.receipt?.verdict === 'approved' ? 2 : p.txs?.fund ? 1 : 0;
  const env = p?.receipt?.envelope;
  const rc = useMemo(() => (env ? checkReceipt(env, { pinnedPqKeyHash: p.receipt.pqKeyHashPinned, recordedHash: p.hashes.receiptSha256, anchoredData: p.hashes.anchoredData }) : null), [env, p]);
  const [probe, setProbe] = useState(''); const cmp = probe ? compareHash(probe, p?.hashes?.anchoredData) : null;
  const chain = p?.chain ?? {};
  // custody v2 releases are signed by keys 1,2,3,4 (5-key escrow); older tasks by 1,2,3. Before a release, new tasks are v2.
  const relKeys: number[] | undefined = chain.releaseSignerSet?.senderKeyIndexes ?? p?.signerSets?.release ?? undefined;
  const v3 = relKeys ? relKeys.includes(0) : (p?.custody?.version ?? 3) === 3; // v3 release is signed by keys 0,1,2,3 (4 keys, no hirer key)
  const v2 = !v3 && (relKeys ? relKeys.includes(4) : (p?.custody?.version ?? 2) === 2);
  return (
    <div className="space-y-5">
      <PageHead title={<>Proof <span className="hash text-[22px] font-medium tracking-normal text-muted sm:text-[28px]">{taskId}</span></>} lead={`Public and checkable by anyone: the contract's decision, the ${v2 ? 'four keys (custody v2)' : 'three keys'} that ${stage >= 3 ? 'moved' : 'must sign to move'} the wage, and the anchor on chain. Signatures are verified in this browser.`} />
      <RealRunNote taskId={taskId} />
      {STUCK_LABELS[taskId] && <div role="note" className="rounded-xl border border-amber-text/40 bg-amber-tint p-3 text-[14.5px] text-amber-text" data-testid="stuck-label">{STUCK_LABELS[taskId]}</div>}
      {p && p.status !== 'released' && p.status !== 'refunded' && !STUCK_LABELS[taskId] && p.deadline && Date.parse(p.deadline) < Date.now() && <div role="note" className="rounded-xl border border-amber-text/40 bg-amber-tint p-3 text-[14.5px] text-amber-text">{honestStatus({ id: taskId, status: p.status, deadline: p.deadline })}. This task is past its deadline and is not active.</div>}
      {taskId && <BothDirections taskId={taskId} />}
      {q.isLoading && <div className="space-y-3" role="status"><p className="text-sm text-muted">Reading this proof from the API and re-reading its transactions on the Concordium testnet node…</p><Sk className="h-[420px] w-full rounded-2xl" /></div>}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      {p && (<>
        <Card className="!p-5 sm:!p-6">
          <div className="flex flex-wrap items-start justify-between gap-3"><h2 className="headline text-[30px] sm:text-[36px]">{stage === 4 ? 'The rings hold.' : stage === 3 ? 'Released. Anchor pending.' : stage === 2 ? 'The contract decided.' : stage === 1 ? 'Wage locked. Gate closed.' : 'Waiting for the wage.'}</h2>{fields && <Tag kind="neutral">checked in your browser</Tag>}</div>
          <div className="mt-4 grid items-start gap-6 md:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-10">
            <div className="mx-auto w-full max-w-[440px]"><RingsArt v3={v3} v2={v2} stage={stage} wageLabel={fields?.wage ? fields.wage.split(' ')[0] : undefined} anchorLabel={fields?.anchor ?? undefined} decidedLabel={fields?.decided ?? undefined} /></div>
            {fields && <RingsFacts f={fields} />}
          </div>
        </Card>
        <p className="text-xs text-muted">{v3 ? <>{ENFORCEMENT} {ENFORCEMENT_NOTE}</> : <>{ENFORCEMENT_V2} {ENFORCEMENT_NOTE_V2}</>}</p>
        {taskId === WALLET_RUN.taskId && <WalletRun compact />}
        <CaptureInfoCard taskId={taskId} />
        <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionTitle aside={<Source />}>The task</SectionTitle>
          <p className="text-sm">Status <Tag kind={p.status === 'released' ? 'pass' : 'neutral'}>{p.status}</Tag> · agent #{p.agentToken} · wage {p.wage}</p>
          <p className="mt-1 text-sm text-muted">{p.escrow.design}</p>
          <p className="mt-1 text-sm">Worker <Mono>{workerAccount ?? 'nobody has accepted yet'}</Mono></p>
          <p className="mt-1 text-sm">Escrow <Mono>{p.escrow.account ?? 'not created yet'}</Mono></p>
        </Card>
        {p.policy && <PolicyTxs policy={p.policy} />}
        <Card>
          <SectionTitle>Transactions and signer sets</SectionTitle>
          <ul className="space-y-2 text-sm">
            {(['deploy', 'fund', 'release', 'refund', 'anchor'] as const).filter(k => p.txs[k]).map(k => <li key={k} className="flex flex-wrap items-center gap-2"><span className="w-16 font-medium">{k}</span><TxLink hash={p.txs[k].hash} label={short(p.txs[k].hash, 12, 8)} /></li>)}
          </ul>
          {chain.releaseSignerSet && <p className="mt-3 text-sm">Release signed by key indexes <strong className="num">{chain.releaseSignerSet.senderKeyIndexes.join(', ')}</strong> ({p.escrow?.custodyVersion === 2 ? 'custody v2, 5 keys, threshold 4: 1 worker, 2 verifier A, 3 verifier B, 4 worker B; key 0 is the agent' : 'custody v1, 4 keys, threshold 3: 1 worker, 2 verifier A, 3 verifier B; key 0 is the agent'}), sponsor key {chain.releaseSignerSet.sponsorKeyIndexes.join(', ')} <Source title="Read from the chain block for this transaction" /></p>}
          {p.identityAtRelease && <p className="mt-3 text-sm" data-testid="identity-at-release"><strong>Identity re-checked at payment time:</strong> {p.identityAtRelease.ok ? <>the worker record on the policy contract still held (residence {p.identityAtRelease.residence}, valid to {String(p.identityAtRelease.expires).slice(0, 10)}, {p.identityAtRelease.record})</> : <>refused: {p.identityAtRelease.reason}</>}, read {String(p.identityAtRelease.at).slice(0, 19).replace('T', ' ')} UTC. The verifier reads it again itself before it attests.{p.identityAtRelease.vaaTxOnChain && <> The Verify &amp; Access audit transaction was read again: {p.identityAtRelease.vaaTxOnChain}.</>}{p.identityAtRelease.anchorTx && <> This check is anchored with its time: <TxLink hash={p.identityAtRelease.anchorTx} label="QHI1" />.</>}</p>}
          {p.signerSets?.release && !chain.releaseSignerSet && <p className="mt-3 text-sm text-muted">Signer set recorded by the service: {p.signerSets.release.join(', ')} (the chain read is unavailable).</p>}
        </Card>
        <Card>
          <SectionTitle aside={<Tag kind="neutral">checked in your browser</Tag>}>Signatures and anchor</SectionTitle>
          {!env && <p className="text-sm text-muted">No signed proof yet: it is issued when the wage is released.</p>}
          {rc && (
            <ul className="space-y-2">
              <Check ok={rc.verdict.ed25519}>Ed25519 signature {rc.verdict.ed25519 ? 'valid' : 'INVALID'}</Check>
              <Check ok={rc.verdict.mldsa65}>ML-DSA-65 second-witness signature {rc.verdict.mldsa65 ? 'valid' : 'INVALID'}, key pinned to <Mono>{short(p.receipt.pqKeyHashPinned, 8, 6)}</Mono></Check>
              <Check ok={rc.hashMatchesRecorded}>Envelope hash recomputed here equals the recorded hash <Mono>{short(rc.recomputedHash, 10, 6)}</Mono></Check>
              <Check ok={rc.matchesAnchor}>"HND1" + that hash equals the data anchored on chain {chain.anchor && <Source title="Anchor read back from the chain by the API" />}</Check>
              <Check ok={chain.bogusHashControl ? chain.bogusHashControl.pass : !rc.bogus.matches}>Control: a random hash does <strong>not</strong> match the anchor {chain.bogusHashControl ? '(server read)' : '(local)'}</Check>
            </ul>
          )}
          <div className="mt-4"><label htmlFor="bogus" className="text-sm font-medium">Paste any hash to test it against the anchor</label>
            <input id="bogus" value={probe} onChange={e => setProbe(e.target.value)} placeholder="64 hex characters" className="hash mt-1 min-h-11 w-full rounded-xl border border-control bg-card px-3 text-sm" />
            {cmp && <p role="status" className="mt-1 text-sm">{cmp.matches === null ? 'Not a 64-character hex hash.' : cmp.matches ? <Tag kind="pass">matches the anchor</Tag> : <Tag kind="fail">does NOT match the anchor</Tag>}</p>}</div>
        </Card>
        <Card>
          <SectionTitle>Hashes</SectionTitle>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">Photo (plain)</dt><dd><Mono>{p.hashes.proofPlaintextSha256 ?? 'none'}</Mono></dd>
            <dt className="text-muted">Photo (sealed)</dt><dd><Mono>{p.hashes.proofCiphertextSha256 ?? 'none'}</Mono></dd>
            <dt className="text-muted">Proof hash</dt><dd><Mono>{p.hashes.receiptSha256 ?? 'none'}</Mono></dd>
            <dt className="text-muted">Anchored</dt><dd><Mono>{p.hashes.anchoredData ?? 'none'}</Mono></dd>
          </dl>
          <p className="mt-2 text-xs text-muted">{p.sealed}</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-muted">{(p.limits as string[]).map(l => <li key={l}>{plainCopy(l)}</li>)}</ul>
          
        </Card>
        </div>
      </>)}
    </div>
  );
}
