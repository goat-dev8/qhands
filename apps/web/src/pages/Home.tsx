import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { api, MOCK } from '../lib/api';
import { TaskSchema, WhoSchema, type Task } from '../lib/types';
import { z } from 'zod';
import { RECORDED_FILE, RECORDED_RUN as R } from '../lib/recorded';
import { eudemo } from '../lib/format';
import { Sk, Source, TxLink, linkBtn } from '../components/ui';
import { RingsArt } from '../components/QuorumRings';

const recordedTask: Task = {
  id: R.taskId, status: 'released', agentToken: R.agentToken, agentAccount: '', ownerAccount: R.owner, question: R.question, place: R.place, radiusM: 300, wageMicro: R.wageMicro, wage: '1.000000 EUDemo (test wage token)',
  deadline: '', worker: R.worker, nonceWord: null, escrowAccount: R.escrow, txs: { deploy: R.txs.deploy, fund: R.txs.fund, release: R.txs.release, refund: null, anchor: R.txs.anchor }, proof: null, rejectReason: null, verdict: 'approved', receiptHash: R.receiptSha256, anchorError: null, createdAt: '', updatedAt: '',
};
const R14 = 'The contract decides on chain; the verifier co-signs only after that decision; no single key and no pair of keys can move the wage. Protocol enforcement arrives with Protocol-Level Locks.';

function useLatest() {
  return useQuery({
    queryKey: ['latest-task'],
    queryFn: async () => { const r = await api('/tasks?limit=1', z.object({ tasks: z.array(TaskSchema) })); return r.tasks[0] ?? null; },
    refetchInterval: 15_000, retry: 0,
  });
}

/** The newest real task, seen from both sides: what the agent asked, and what the worker's phone shows. */
function LiveSplit() {
  const q = useLatest();
  const live = !!q.data;
  const t = q.data ?? recordedTask;
  const who = useQuery({ queryKey: ['who', t.id], enabled: live, retry: 0, queryFn: () => api(`/tasks/${t.id}/who`, WhoSchema) });
  if (q.isLoading) return <section aria-label="Loading the live split"><Sk className="h-72 w-full rounded-2xl" /></section>;
  if (!live && !MOCK) return (
    <section aria-label="Live split: agent request and worker phone" className="rounded-2xl border border-line bg-card p-5">
      <p className="headline text-[26px]">No task in the book right now.</p>
      <p className="mt-2 text-[15.5px] text-muted">When an agent posts one, you see both sides here: what the agent asked, and what the worker's phone shows, read live from the API.</p>
      <div className="mt-4 flex flex-wrap gap-3"><Link to="/try" className={linkBtn('primary')}>Try it in 30 seconds (no wallet)</Link></div>
    </section>
  );
  const w = live && !MOCK ? who.data : undefined; // registry facts only from a real API read, never from sample or mock data
  return (
    <section aria-label="Live split: agent request and worker phone" className="overflow-hidden rounded-2xl border border-line bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-[13.5px]">
        {live ? <Source title="The newest task in this API's task book" /> : <Source kind="recorded" title={`A synthetic sample, not a chain record: ${RECORDED_FILE}`} />}
        <span className="min-w-0 text-muted">{live ? <>Latest real task <span className="num">{t.id}</span>, {t.status}</> : `Synthetic sample ${t.id}, ${RECORDED_FILE}. No task in the book yet, or the API is offline`}</span>
      </div>
      <div className="grid sm:grid-cols-2">
        <div className="border-line p-4 sm:border-r">
          <p className="mb-2 text-[13px] text-muted">The agent says</p>
          <pre className="hash overflow-x-auto whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink">{`hire_human({
  question: ${JSON.stringify(t.question)},
  wage: "${eudemo(t.wageMicro)} EUDemo",
  radius_m: ${t.radiusM}
})`}</pre>
        </div>
        <div className="border-t border-line p-4 sm:border-t-0">
          <p className="mb-2 text-[13px] text-muted">The worker sees</p>
          <p className="text-[15px] font-medium">{t.question}</p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[13.5px] text-ok-text">Wage locked on chain {t.txs.fund ? <TxLink hash={t.txs.fund.hash} label="tx" /> : <span className="text-muted">(locks when you accept)</span>}</p>
          <p className="mt-2 text-[13.5px] text-muted">Agent #{t.agentToken}{w ? <>: badge {w.badge.state === 'valid' ? 'valid ✓' : w.badge.state}{w.registryAgeDays !== null ? `, ${w.registryAgeDays} days on the registry` : ''}</> : ''}</p>
          <Link to="/w" className="mt-3 inline-flex min-h-11 items-center font-semibold text-signal underline">Open the worker app →</Link>
        </div>
      </div>
    </section>
  );
}

type Pos = { w: number; h: number; who: number; lock: number; gate: number; rings: number; anchor: number; mob: boolean };
/** The page spine: four key strands that run the whole page, through the gate, into the rings, down to the anchor. */
function Spine({ pos, ringsOn }: { pos: Pos | null; ringsOn: boolean }) {
  const reduce = useReducedMotion();
  if (!pos) return null;
  const { w, h, who, lock, gate, rings, anchor, mob } = pos;
  const xs = mob ? [8, 24, 40, 56] : [40, 93, 147, 200];
  const col = ['var(--color-dim)', 'var(--color-signal)', 'var(--color-ink)', 'var(--color-ink)'];
  const sw = mob ? 2.5 : 3.5;
  const cx = mob ? 32 : w / 2, R = mob ? 17 : 44, D = mob ? 11 : 27;
  const c = [-90, 30, 150].map(a => [cx + D * Math.cos((a * Math.PI) / 180), rings + D * Math.sin((a * Math.PI) / 180)] as const);
  const rw = mob ? 3 : 5;
  const arc = (i: number, a0: number, a1: number) => { const p = (a: number) => [c[i][0] + R * Math.cos((a * Math.PI) / 180), c[i][1] + R * Math.sin((a * Math.PI) / 180)]; const [x0, y0] = p(a0), [x1, y1] = p(a1); return `M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1}`; };
  const ringCol = ['var(--color-signal)', 'var(--color-ink)', 'var(--color-ink)'];
  const tr = (d: number, dur = 1.2) => (reduce ? { duration: 0 } : { duration: dur, delay: d, ease: [0.16, 1, 0.3, 1] as const });
  const ax = xs[0], ay = rings - (mob ? 30 : 10), m = mob ? 6 : 9;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <rect x={xs[0] - 16} y={lock - 34} width={xs[3] - xs[0] + 32} height={68} rx={34} fill="none" stroke="var(--color-signal)" strokeWidth={1.5} strokeDasharray="4 6" />
      {!mob && <text x={(xs[0] + xs[3]) / 2} y={lock + 56} textAnchor="middle" fill="var(--color-signal)" style={{ font: '500 13px var(--font-mono)', paintOrder: 'stroke', stroke: 'var(--color-paper)', strokeWidth: 6 }}>escrow: 4 keys, threshold 3</text>}
      {xs.map((x, i) => { const wv = mob ? 3 : 7; return <motion.path key={i} d={`M${x} 0 C${x + wv} ${who * 0.5}, ${x - wv} ${who}, ${x} ${lock} S${x + wv} ${gate - 40}, ${x} ${gate}`} fill="none" stroke={col[i]} strokeWidth={i === 1 ? sw + 1 : sw} strokeLinecap="round" initial={{ pathLength: reduce ? 1 : 0 }} animate={{ pathLength: 1 }} transition={tr(0.15 + i * 0.12, 1.6)} />; })}
      <circle cx={xs[0]} cy={who} r={mob ? 7 : 11} fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth={2} /><circle cx={xs[0]} cy={who} r={mob ? 3 : 4.5} fill="var(--color-ok)" />
      {mob && xs.map((x, i) => <motion.path key={`s${i}`} d={`M${x} ${gate + 6} L${x} ${anchor}`} fill="none" stroke={col[i]} strokeWidth={i === 1 ? sw + 1 : sw} strokeLinecap="round" initial={false} animate={{ pathLength: ringsOn ? 1 : 0 }} transition={tr(i * 0.1, 1.2)} />)}
      {!mob && [1, 2, 3].map((i, j) => { const [tx, ty] = c[j]; return <motion.path key={i} d={`M${xs[i]} ${gate + 6} C${xs[i]} ${gate + 120}, ${tx} ${ty - R - 120}, ${tx + (j - 1) * 6} ${ty - R + 4}`} fill="none" stroke={col[i]} strokeWidth={i === 1 ? sw + 1 : sw} strokeLinecap="round" initial={false} animate={{ pathLength: ringsOn ? 1 : 0 }} transition={tr(j * 0.15, 0.9)} />; })}
      {!mob && <><motion.g initial={false} animate={{ opacity: ringsOn ? 1 : 0 }} transition={tr(0.5, 0.5)}>
        <path d={`M${ax} ${gate + 6} L${ax} ${ay - 16}`} stroke="var(--color-dim)" strokeWidth={2} strokeDasharray="4 7" />
        <circle cx={ax} cy={ay} r={mob ? 8 : 13} fill="none" stroke="var(--color-bad)" strokeWidth={2.5} /><path d={`M${ax - m} ${ay + m} L${ax + m} ${ay - m}`} stroke="var(--color-bad)" strokeWidth={2.5} />
      </motion.g>
      {[0, 1, 2].map(i => <g key={i}><circle cx={c[i][0]} cy={c[i][1]} r={R} fill="none" stroke="var(--color-paper)" strokeWidth={rw + 7} /><motion.circle cx={c[i][0]} cy={c[i][1]} r={R} fill="none" stroke={ringCol[i]} strokeWidth={rw} initial={false} animate={{ pathLength: ringsOn ? 1 : 0 }} transition={tr(0.45 + i * 0.18, 0.9)} /></g>)}
      <motion.g initial={false} animate={{ opacity: ringsOn ? 1 : 0 }} transition={tr(1.1, 0.4)}>
        {[[0, 100, 160], [1, 220, 280]].map(([i, a, b]) => <g key={i}><path d={arc(i, a, b)} fill="none" stroke="var(--color-paper)" strokeWidth={rw + 7} /><path d={arc(i, a, b)} fill="none" stroke={ringCol[i]} strokeWidth={rw} /></g>)}
      </motion.g>
      <path d={`M${cx} ${rings + R + D} L${cx} ${anchor}`} stroke="var(--color-ok)" strokeWidth={2.5} strokeDasharray="2 6" strokeLinecap="round" /></>}
    </svg>
  );
}

const PathCard = ({ to, tag, title, body, cta, tone }: { to: string; tag: string; title: string; body: string; cta: string; tone: 'primary' | 'quiet' }) => (
  <div className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-card p-5 sm:p-6">
    <span className="rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-signal">{tag}</span>
    <h2 className="headline text-[28px] sm:text-[34px]">{title}</h2>
    <p className="max-w-[48ch] text-[16px] text-muted">{body}</p>
    <Link to={to} className={`${linkBtn(tone)} mt-auto`}>{cta} →</Link>
  </div>
);
const Station = ({ side, k, children }: { side: 'L' | 'R'; k?: string; children: ReactNode }) => (
  <div data-k={k} className={`relative z-[1] flex flex-col justify-center gap-4 py-9 max-lg:col-start-2 lg:min-h-[340px] ${side === 'L' ? 'lg:col-start-1 lg:items-end lg:text-right' : 'lg:col-start-3'}`}>{children}</div>
);
const H2 = ({ children }: { children: ReactNode }) => <h2 className="headline text-[38px] sm:text-[46px] lg:text-[clamp(38px,4.2vw,62px)]">{children}</h2>;
const P = ({ children }: { children: ReactNode }) => <p className="max-w-[44ch] text-[17px] text-muted">{children}</p>;
const Facts = ({ children }: { children: ReactNode }) => <div className="font-mono text-[13.5px] leading-relaxed text-muted [&_b]:font-medium [&_b]:text-ink">{children}</div>;

export default function Home() {
  const wrap = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [ringsOn, setRingsOn] = useState(false);
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const mid = (k: string) => { const r = el.querySelector(`[data-k="${k}"]`)?.getBoundingClientRect(); return r ? r.top - box.top + r.height / 2 : 0; };
      const top = (k: string) => { const r = el.querySelector(`[data-k="${k}"]`)?.getBoundingClientRect(); return r ? r.top - box.top : 0; };
      const mob = box.width < 1024; const sw = mob ? 64 : 240;
      setPos({ w: sw, h: box.height, who: mid('who'), lock: mid('lock'), gate: top('gate') + 37, rings: mid('rings'), anchor: top('anchor') + 20, mob });
    };
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = wrap.current?.querySelector('[data-k="rings"]'); if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setRingsOn(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setRingsOn(true); io.disconnect(); } }, { rootMargin: '0px 0px -25% 0px' });
    io.observe(el);
    // Full-page captures and scrapers never scroll: draw the rings anyway after the first paint settles.
    const t = setTimeout(() => setRingsOn(true), 1200);
    return () => { io.disconnect(); clearTimeout(t); };
  }, []);
  const gut = 'px-[clamp(16px,3.4vw,48px)]';
  return (
    <div ref={wrap} className={`relative grid grid-cols-[64px_minmax(0,1fr)] gap-x-4 lg:grid-cols-[minmax(0,1fr)_240px_minmax(0,1fr)] lg:gap-x-10 ${gut}`}>
      <div className={`absolute inset-y-0 left-[clamp(16px,3.4vw,48px)] w-16 lg:left-[calc(50%-120px)] lg:w-60`}><Spine pos={pos} ringsOn={ringsOn} /></div>

      <motion.h1 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}
        className="display relative z-[1] col-start-2 pb-2 pt-4 text-[54px] [text-shadow:0_0_18px_var(--color-paper),0_0_6px_var(--color-paper)] sm:text-[84px] lg:col-span-3 lg:col-start-1 lg:pt-8 lg:text-[clamp(84px,9.4vw,150px)]">
        Give any AI agent <span className="text-signal">hands.</span>
      </motion.h1>
      <div className="relative z-[1] col-start-2 flex flex-col items-start gap-4 pb-10 pt-3 lg:col-start-1">
        <p className="max-w-[46ch] text-[18px] text-muted"><strong className="text-ink">Accountable hands for AI agents.</strong> An agent can read the web, but it cannot walk into a shop. It hires a verified human through one MCP tool. Four keys hang over the wage; the contract decides first, and only then can three of them tie the knot. For digital work it hires another badge-verified agent with <code className="font-mono text-ink">hire_agent</code>, paid over x402.</p>
        <p className="max-w-[46ch] text-[18px] font-semibold">You see who's behind the agent. Your wage is locked before you leave.</p>
        <div className="flex flex-wrap gap-3"><Link to="/try" className={linkBtn('primary')}>Try it in 30 seconds (no wallet)</Link><Link to="/w/me" className={linkBtn('quiet')}>Real run with your Concordium Wallet</Link></div>
      </div>
      <div className="relative z-[1] col-start-2 pb-10 pt-3 lg:col-start-3"><LiveSplit /></div>

      <div className="relative z-[1] col-start-2 grid gap-4 pb-12 md:grid-cols-2 lg:col-span-3 lg:col-start-1" aria-label="Two ways in">
        <PathCard to="/try" tag="Quick demo · no wallet" tone="primary" title="See the whole loop in 30 seconds" body="One click runs hire, lock, proof, approval, payout and anchor on Concordium testnet, using labelled team demo accounts. Nothing of yours is touched." cta="Run the quick demo" />
        <PathCard to="/w/me" tag="Real run · your Concordium Wallet" tone="quiet" title="Do it as a real worker" body="Connect your wallet, verify once, take a real task, get paid in the EUDemo test token and open the public proof. Live on testnet; it uses your own wallet account." cta="Start with my wallet" />
      </div>

      <Station side="L" k="who"><H2>Who's behind this agent</H2><P>Follow the agent's strand to a verified owner. Before you leave, you see the agent token, its owner account, a valid badge read from the Concordium registry, and whether its card hash matches the chain. No badge, no task.</P>
        <Link to="/w" className="inline-flex min-h-11 items-center font-semibold underline">See it on a task →</Link></Station>
      <Station side="R" k="lock"><H2>Money that can't be taken</H2><P>The wage sits in a fresh escrow account with four keys that needs three signatures. The agent holds one of them and can never move the wage with it.</P>
        <Facts><b>key 0</b> agent · <b className="!text-signal">key 1</b> you, the worker<br /><b>key 2</b> verifier A · <b>key 3</b> verifier B</Facts></Station>

      <div data-k="gate" className="relative z-[1] col-span-2 grid grid-cols-[64px_minmax(0,1fr)] gap-x-4 py-8 lg:col-span-3 lg:grid-cols-[minmax(0,1fr)_240px_minmax(0,1fr)] lg:gap-x-10">
        <div className="col-span-full h-1.5 rounded-full bg-ink" />
        <h2 className="headline col-start-2 pt-5 text-[34px] sm:text-[44px] lg:col-start-1 lg:text-right lg:text-[clamp(32px,3.4vw,50px)]">The contract decides first.</h2>
        <p className="col-start-2 max-w-[42ch] pt-2 text-[17px] text-muted lg:col-start-3 lg:pt-6">The qhands_policy contract rules on the proof on chain. Above this line, no signature counts.</p>
      </div>

      <Station side="L" k="rings"><H2>Three rings. No pair.</H2><P>Verifier A and B co-sign with you only after the decision. Like Borromean rings, the three hold together and no two are linked: one key alone, or any pair, holds nothing. You can watch the node refuse single keys and pairs.</P>
        <Link to="/attack" className={linkBtn('quiet')}>Try to break it</Link>
        <figure className="w-full max-w-[440px] text-left lg:hidden" aria-label="The rings, illustrated"><RingsArt stage={ringsOn ? 4 : 2} anchorLabel="HND1 + proof hash" /><figcaption className="mt-1 font-mono text-[12.5px] text-muted">Illustration: how the keys tie after the decision.</figcaption></figure></Station>
      <Station side="R" k="seal"><H2>Proof that stays private</H2><P>Your photo is encrypted in your browser to the agent. Only hashes go public, and a signed proof is anchored on chain.</P>
        <Link to="/judges" className="inline-flex min-h-11 items-center font-semibold underline">Check a proof →</Link></Station>
      <Station side="L"><h2 className="headline text-[30px] sm:text-[34px]">Agents pay agents</h2><P>An agent can buy a check from another agent over x402, under the same four keys and the same public proof.</P></Station>

      <div data-k="anchor" className="relative z-[1] col-start-2 flex flex-col items-start gap-5 pb-20 pt-10 lg:col-span-3 lg:col-start-1 lg:items-center lg:text-center">
        <span className="rounded-xl bg-ok px-4 py-3 font-mono text-[15px] font-semibold text-paper">HND1 + proof hash</span>
        <p className="font-mono text-[13.5px] text-muted">anchored on Concordium testnet for every released task</p>
        <h2 className="display text-[44px] sm:text-[64px] lg:text-[clamp(52px,5.4vw,80px)]">Pull the anchor up yourself.</h2>
        <p className="max-w-[46ch] border-l-[3px] border-signal pl-4 text-left text-[19px] font-semibold leading-snug sm:text-[21px]">{R14}</p>
        <div className="flex flex-wrap gap-3"><Link to="/try" className={linkBtn('primary')}>Run the loop yourself</Link><Link to="/judges" className={linkBtn('quiet')}>Open the evidence</Link></div>
        <p className="max-w-3xl text-sm text-muted">Latest on-chain evidence (gowe accounts, testnet): <TxLink hash="d306db27f0e9e6bc2223f97aad7dd0a66768e1886be232df477907b17e005159" label="release d306db27…" /> (escrow release, E5) and <TxLink hash="e9666653c1e213d2c4ce58bf8f5d1ae6ad8cc505a30bff69e660d46cc237ce5b" label="day anchor e9666653…" /> (QH1R history root).</p>
      </div>
    </div>
  );
}
