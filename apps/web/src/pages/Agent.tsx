import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, plain } from '../lib/api';
import { TaskSchema, type Task } from '../lib/types';
import { openPhoto } from '../lib/crypto';
import { eudemo, short } from '../lib/format';
import { Btn, Card, ErrorBox, Mono, PageHead, Sk, Source, Tag, TeamDemo, TxLink } from '../components/ui';
import { RingsFacts } from '../components/QuorumRings';
import { useProofFields } from '../lib/proofFields';
import { Link } from 'react-router-dom';
import { OwnerProofCard } from '../components/OwnerProofCard';
import { Stepper } from '../design/Stepper';
import { HIRE_STEPS, hireCurrentFromStatus } from '../design/journeys';
import { Tabs } from '../design/blocks';
import { taskLabel } from '../components/ux/taskLabel';
import { useOwnerConnected } from '../components/ux/useOwnerWallet';

const TEAM_AGENTS = ['1716', '1722'];

interface Kit { agentToken: string; tasks: Record<string, string>; kemSecretKey: string; label?: string }
const parseKit = (s: string): Kit => { const k = JSON.parse(s); if (!k || typeof k.kemSecretKey !== 'string' || typeof k.tasks !== 'object') throw new Error('This is not a QHands owner key file.'); return k; };

export default function Agent() {
  const { token = '' } = useParams(); const [sp] = useSearchParams();
  const [kit, setKit] = useState<Kit | null>(() => { if (sp.get('kit') !== 'session') return null; try { const r = sessionStorage.getItem('hands.kit.' + token); return r ? parseKit(r) : null; } catch { return null; } });
  const [kitErr, setKitErr] = useState('');
  const q = useQuery({ queryKey: ['agent', token], retry: 0, refetchInterval: 8000, queryFn: () => api(`/agents/${token}`, z.object({ agentToken: z.string(), tasks: z.array(TaskSchema), note: z.string() })) });
  const load = async (f?: File) => { if (!f) return; try { setKit(parseKit(await f.text())); setKitErr(''); } catch (e) { setKitErr(plain(e)); } };
  const shown = q.data?.agentToken ?? token; const team = TEAM_AGENTS.includes(shown);
  // owner wording only once the Browser Wallet is connected to this site with the agent's owner account
  const owner = useOwnerConnected(q.data?.tasks[0]?.ownerAccount);
  return (
    <div className="space-y-5">
      <PageHead title={owner ? <>Agent #{shown}: owner console</> : <>Agent #{shown}{team ? ' (team-run)' : ''}: hires and proofs</>}
        lead={owner ? 'Your hires, their proofs and sealed photos. Decrypted only in this browser.' : 'Every hire of this agent and its public proof. Sealed photos open only with the owner key, in the owner\'s browser.'} />
      <Journey tasks={q.data?.tasks} />
      {team && <p><TeamDemo /> <span className="text-sm text-muted">Team-run agent, not an outside user.</span></p>}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-3 lg:order-1">
      {q.isLoading && <Sk className="h-32 w-full" />}
      {q.isError && <ErrorBox>{plain(q.error)}</ErrorBox>}
      {q.data && <div className="flex flex-wrap items-center gap-2 text-sm"><Source />{token === '7002' && <TeamDemo />}</div>}
      {q.data?.tasks.length === 0 && <Card><p className="text-[15px] text-muted">No tasks for this agent on this server yet. Connect your agent, then call hire_human.</p></Card>}
      {q.data?.tasks.map(t => <TaskRow key={t.id} t={t} kit={kit} />)}
      </div>
      <div className="space-y-3 lg:sticky lg:top-6 lg:order-2">
      <Connect />
      <OwnerProofCard token={token} compact />
      <Card>
        <h2 className="headline text-[21px]">{owner ? 'Your owner key' : 'Owner key (for the agent\'s owner)'}</h2>
        {kit ? <p className="mt-1 text-sm"><Tag kind="pass">key loaded</Tag> {kit.label ? <span className="text-muted">{kit.label}</span> : null} · {Object.keys(kit.tasks).length} task key(s)</p>
          : <p className="mt-1 text-sm text-muted">No key loaded: you can read public data but not open sealed photos.</p>}
        <label className="mt-3 inline-flex min-h-12 cursor-pointer items-center rounded-full bg-signal px-5 text-[15px] font-semibold text-paper focus-within:outline focus-within:outline-3 focus-within:outline-signal hover:brightness-105">Load key file (stays on this device)<input type="file" accept="application/json,.json" className="sr-only" onChange={e => void load(e.target.files?.[0])} /></label>
        {kitErr && <div className="mt-2"><ErrorBox>{kitErr}</ErrorBox></div>}
      </Card>
      </div>
      </div>
    </div>
  );
}

function TaskRow({ t, kit }: { t: Task; kit: Kit | null }) {
  const [open, setOpen] = useState(false); const [img, setImg] = useState<{ url: string; meta: unknown; hashOk: boolean } | null>(null); const [err, setErr] = useState(''); const [rep, setRep] = useState<{ check: string; ok: boolean }[] | null>(null); const [busy, setBusy] = useState('');
  const key = kit?.tasks[t.id];
  const decrypt = async () => {
    setBusy('decrypt'); setErr('');
    try {
      const r = await api(`/tasks/${t.id}/sealed-proof`, z.object({ sealed: z.any(), meta: z.any() }), { headers: { 'x-agent-key': key! } });
      const bytes = openPhoto(r.sealed, kit!.kemSecretKey, t.id); // throws on a wrong key, tampering or a hash mismatch
      setImg({ url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' })), meta: r.meta, hashOk: true });
    } catch (e) { setErr('Could not open the proof: ' + plain(e)); } finally { setBusy(''); }
  };
  const replay = async () => {
    setBusy('replay'); setErr('');
    try { const r = await api(`/replay?agent=${t.agentToken}&date=${t.createdAt.slice(0, 10)}`, z.object({ tasks: z.array(z.object({ taskId: z.string(), lines: z.array(z.object({ check: z.string(), ok: z.boolean() })) })) })); setRep(r.tasks.find(x => x.taskId === t.id)?.lines ?? []); }
    catch (e) { setErr(plain(e)); } finally { setBusy(''); }
  };
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2"><span className="hash font-semibold">{t.id}</span><Tag kind={t.status === 'released' ? 'pass' : 'neutral'}><span data-testid="task-status">{taskLabel(t)}</span></Tag><span className="num text-sm">{eudemo(t.wageMicro)} EUDemo</span><button className="ml-auto min-h-11 font-semibold underline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Open'}</button></div>
      <p className="text-sm text-muted">{t.question}</p>
      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
          {t.status === 'released' && <ProofFacts id={t.id} />}
          <div className="flex flex-wrap gap-3">{t.escrowAccount && <span>Escrow <Mono>{short(t.escrowAccount, 8, 6)}</Mono></span>}{(['deploy', 'fund', 'release', 'refund', 'anchor'] as const).map(k => t.txs[k] && <TxLink key={k} hash={t.txs[k]!.hash} label={`${k} ${short(t.txs[k]!.hash, 6, 4)}`} />)}</div>
          <div className="flex flex-wrap gap-2">
            {t.proof && <Btn tone="ink" disabled={!key} busy={busy === 'decrypt'} onClick={decrypt}>Decrypt the proof here</Btn>}
            {t.proof && !key && <span className="self-center text-muted">Load a key file that contains a key for this task.</span>}
            <Btn tone="quiet" busy={busy === 'replay'} onClick={replay}>Replay from the chain</Btn>
            <Link to={`/proof/${t.id}`} className="inline-flex min-h-11 items-center font-semibold underline">Public proof page</Link>
          </div>
          {err && <ErrorBox>{err}</ErrorBox>}
          {img && <figure><img src={img.url} alt="Decrypted proof photo" className="max-h-80 rounded-xl" /><figcaption className="mt-1 text-[13px] text-muted">Decrypted in this browser. Hash check passed. Capture: <Mono>{JSON.stringify(img.meta)}</Mono></figcaption></figure>}
          {rep && <ul className="space-y-1">{rep.map(l => <li key={l.check} className="flex gap-2"><Tag kind={l.ok ? 'pass' : 'fail'}>{l.ok ? 'ok' : 'fail'}</Tag><span>{l.check}</span></li>)}{rep.length === 0 && <li className="text-muted">Nothing to replay yet.</li>}</ul>}
        </div>
      )}
    </Card>
  );
}

/** The ten public proof facts for one task, read from /proof and checked in this browser. */
function ProofFacts({ id }: { id: string }) {
  const { q, fields } = useProofFields(id);
  if (q.isLoading) return <Sk className="h-40 w-full" />;
  return fields ? <div className="rounded-xl border border-line bg-raise px-4 py-2"><RingsFacts f={fields} /></div> : null;
}

function Journey({ tasks }: { tasks: Task[] | undefined }) {
  const t = tasks?.[0]; if (!t) return null;
  const cur = hireCurrentFromStatus(t.status); const label = taskLabel(t); const stale = label === 'stale, never funded';
  return (
    <section aria-label="Newest hire" className="grid items-center gap-5 rounded-3xl border border-line bg-card p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div><p className="text-[15px] text-muted">Newest hire <span className="hash">{t.id}</span>{stale ? <>: {label}. No wage was locked for it.</> : null}</p>{!stale && <div className="mt-3"><Stepper labels={HIRE_STEPS} current={cur} label="Hire steps for the newest task" /></div>}</div>
      {t.status === "released" && t.txs.release && <p className="text-[15px] text-muted sm:text-right">Release transaction<br /><TxLink hash={t.txs.release.hash} /></p>}
    </section>
  );
}

function Snip({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div><div className="flex items-center justify-between gap-2"><span className="font-semibold">{label}</span>
      <button className="min-h-11 rounded-full border border-control px-4 font-semibold hover:bg-raise" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }); }}>{done ? "Copied" : "Copy"}</button></div>
      <pre className="hash mt-1 overflow-x-auto whitespace-pre-wrap rounded-xl bg-raise p-3 text-[13px]">{text}</pre></div>
  );
}

function Connect() {
  const base = "https://qhands-api.onrender.com";
  return (
    <Card>
      <h2 className="headline text-[21px]">Connect your agent</h2>
      <p className="mt-1 text-[15px] text-muted">Testnet. Pick how your agent calls us.</p>
      <div className="mt-3"><Tabs label="Connect options" tabs={[
        { id: "mcp", label: "MCP", body: <Snip label="Add to your MCP client" text={`{ "mcpServers": { "qhands": { "url": "${base}/mcp" } } }`} /> },
        { id: "a2a", label: "A2A", body: <Snip label="Agent card" text={"https://qhands.vercel.app/.well-known/agent-card.json"} /> },
        { id: "x402", label: "x402", body: <Snip label="See the 402 challenge" text={`curl -i -X POST ${base}/x402/agent/verify-document-hash`} /> },
      ]} /></div>
    </Card>
  );
}
