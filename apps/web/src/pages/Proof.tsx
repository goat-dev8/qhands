import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, plain } from '../lib/api';
import { checkReceipt, compareHash } from '../lib/receipt';
import { Card, Check, ErrorBox, Mono, SectionTitle, Sk, Source, Tag, TxLink } from '../components/ui';
import { short } from '../lib/format';

export default function Proof() {
  const { taskId = '' } = useParams();
  const q = useQuery({ queryKey: ['proof', taskId], retry: 0, queryFn: () => api<any>(`/proof/${taskId}`) });
  const p = q.data;
  const env = p?.receipt?.envelope;
  const rc = useMemo(() => (env ? checkReceipt(env, { pinnedPqKeyHash: p.receipt.pqKeyHashPinned, recordedHash: p.hashes.receiptSha256, anchoredData: p.hashes.anchoredData }) : null), [env, p]);
  const [probe, setProbe] = useState(''); const cmp = probe ? compareHash(probe, p?.hashes?.anchoredData) : null;
  const chain = p?.chain ?? {};
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="font-display text-3xl font-bold sm:text-4xl">Proof <span className="hash text-2xl text-muted">{taskId}</span></h1>
      {q.isLoading && <Sk className="h-48 w-full" />}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      {p && (<>
        <Card>
          <SectionTitle aside={<Source />}>The task</SectionTitle>
          <p className="text-sm">Status <Tag kind={p.status === 'released' ? 'pass' : 'neutral'}>{p.status}</Tag> · agent #{p.agentToken} · wage {p.wage}</p>
          <p className="mt-1 text-sm text-muted">{p.escrow.design}</p>
          <p className="mt-1 text-sm">Escrow <Mono>{p.escrow.account ?? 'not created yet'}</Mono></p>
        </Card>
        <Card>
          <SectionTitle>Transactions and signer sets</SectionTitle>
          <ul className="space-y-2 text-sm">
            {(['deploy', 'fund', 'release', 'refund', 'anchor'] as const).filter(k => p.txs[k]).map(k => <li key={k} className="flex flex-wrap items-center gap-2"><span className="w-16 font-medium">{k}</span><TxLink hash={p.txs[k].hash} label={short(p.txs[k].hash, 12, 8)} /></li>)}
          </ul>
          {chain.releaseSignerSet && <p className="mt-3 text-sm">Release signed by key indexes <strong className="num">{chain.releaseSignerSet.senderKeyIndexes.join(', ')}</strong> (1 worker, 2 verifier A, 3 verifier B), sponsor key {chain.releaseSignerSet.sponsorKeyIndexes.join(', ')} <Source title="Read from the chain block for this transaction" /></p>}
          {p.signerSets?.release && !chain.releaseSignerSet && <p className="mt-3 text-sm text-muted">Signer set recorded by the service: {p.signerSets.release.join(', ')} (the chain read is unavailable).</p>}
        </Card>
        <Card>
          <SectionTitle aside={<Tag kind="neutral">checked in your browser</Tag>}>Receipt</SectionTitle>
          {!env && <p className="text-sm text-muted">No receipt yet: it is issued when the wage is released.</p>}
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
            <dt className="text-muted">Receipt</dt><dd><Mono>{p.hashes.receiptSha256 ?? 'none'}</Mono></dd>
            <dt className="text-muted">Anchored</dt><dd><Mono>{p.hashes.anchoredData ?? 'none'}</Mono></dd>
          </dl>
          <p className="mt-2 text-xs text-muted">{p.sealed}</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-muted">{(p.limits as string[]).map(l => <li key={l}>{l}</li>)}</ul>
          
        </Card>
      </>)}
    </div>
  );
}
