import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { useNewestReleased } from '../lib/live';
import { BuildStamp } from './BuildStamp';
import { api, MOCK } from '../lib/api';
import { Tag } from './ui';
import { Icon } from './Logo';
import { Mark } from '../design/Logo';
import { Fold } from '../design/blocks';
import { MotionConfig } from 'framer-motion';
import { useDesktop } from './ux/useDesktop';

type Item = readonly [to: string, label: string, icon: string];
const MAIN: Item[] = [['/app', 'Overview', 'overview'], ['/try', 'Watch a hire', 'run'], ['/w/me', 'Work a task', 'wallet'], ['/w', 'Tasks near you', 'pin'], ['/agents/1716', 'Hire from your agent', 'agent'], ['/attack', 'Break it', 'keys']];
const PROOF: Item[] = [['/verdict', 'Free verdict', 'proof'], ['/verify', 'Verify', 'judge'], ['/audit', 'Wage ledger', 'proof'], ['/judges', 'For judges', 'judge'], ['/integration', 'Integration map', 'road'], ['/roadmap', 'Roadmap', 'road']];
const TABS: Item[] = [['/app', 'Overview', 'overview'], ['/try', 'Watch', 'run'], ['/w/me', 'Work', 'wallet'], ['/attack', 'Break', 'keys']];

/** Live status dot: the API answers, and it reports its two separate verifier services. Read from /health, never assumed. */
function Status() {
  const h = useQuery({ queryKey: ['health-status'], enabled: !MOCK, retry: 0, refetchInterval: 30_000, queryFn: () => api('/health', z.object({ ok: z.boolean(), escrowVerifiers: z.string().optional() }).passthrough()) });
  const ok = h.data?.ok; const two = /two separate services/.test(h.data?.escrowVerifiers ?? '');
  return (
    <p className="flex items-center gap-2 text-[14px]" role="status" data-testid="status-dot">
      <span aria-hidden className={`size-2.5 rounded-full ${ok ? 'livedot bg-ok' : h.isError ? 'bg-bad' : 'bg-dim'}`} />
      <span className="text-muted">{ok ? <>API live{two ? ', verifiers A and B' : ''}</> : h.isError ? 'API not answering' : 'Checking the API'}</span>
    </p>
  );
}
const TestnetTags = () => (<><Tag kind="testnet" title="Everything here runs on the Concordium TESTNET. EUDemo is a test token, not money.">Testnet · EUDemo test token</Tag>{MOCK && <Tag kind="recorded" title="The API is replaced by recorded data">Mock API mode</Tag>}</>);
const Fine = () => (
  <p>
    Concordium <strong className="text-ink">testnet</strong> only. No mainnet, no real funds. Accounts marked <strong className="text-ink">TEAM DEMO</strong> are run by the team and are not identity verification. Live today: <strong className="text-ink">Verify &amp; Access</strong> has run three times through a real Browser Wallet on team test accounts, each anchored on chain: worker, owner and business, the business one from a simulated test issuer (<Link className="underline" to="/judges">transactions on the judges page</Link>). No outside users yet.
  </p>
);
export const Foot = ({ wide = false }: { wide?: boolean }) => (
  <footer className={`border-t border-line px-[var(--gut)] py-6 ${wide ? '' : 'pb-28 lg:pb-6'}`}>
    <div className="mx-auto flex max-w-[1240px] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2"><TestnetTags /><span className="text-[14px] text-muted">Team-run agents, no outside users yet.</span></div>
      <Fold title="What is real, what is test" className="max-w-3xl"><Fine /><p><Link className="underline" to="/judges">Open the judges page</Link></p></Fold>
      <BuildStamp />
    </div>
  </footer>
);
export const Brand = ({ to = '/' }: { to?: string }) => <Link to={to} className="inline-flex items-center gap-2.5 font-display text-[21px] font-extrabold tracking-[-0.04em] [font-stretch:118%]" aria-label="QHands, home"><Mark size={30} />QHands</Link>;

export function Layout() {
  const { pathname } = useLocation();
  // /agents without a token: the team agent's page (there is one public agent page per token)
  if (pathname === '/agents' || pathname === '/agents/') return <Navigate to="/agents/1716" replace />;
  return <MotionConfig reducedMotion="user">{pathname === '/' ? <LandingFrame /> : <AppShell />}</MotionConfig>;
}

function AppShell() {
  const { pathname } = useLocation();
  const latest = useNewestReleased(!MOCK);
  const proof: Item[] = [...(latest.data?.id ? [[`/proof/${latest.data.id}`, 'Newest proof', 'proof'] as Item] : []), ...PROOF];
  const [open, setOpen] = useState(false); const desktop = useDesktop();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => { if (desktop) setOpen(false); }, [desktop]);
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [open]);
  const active = (to: string) => (to === '/app' || to === '/w' ? pathname === to : pathname === to || pathname.startsWith(to + '/'));
  const item = ([to, label, icon]: Item, onNav?: () => void) => (
    <li key={to}><NavLink to={to} end onClick={onNav} aria-current={active(to) ? 'page' : undefined} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 font-semibold transition-colors ${active(to) ? 'bg-raise text-ink shadow-[inset_3px_0_0_var(--color-signal)]' : 'text-muted hover:text-ink'}`}><Icon name={icon} /><span>{label}</span></NavLink></li>
  );
  const nav = (onNav?: () => void) => (<nav aria-label="App"><ul className="flex flex-col gap-0.5">{MAIN.map(i => item(i, onNav))}</ul><p className="mx-3 mb-1 mt-5 text-[14px] text-dim">Proof</p><ul className="flex flex-col gap-0.5">{proof.map(i => item(i, onNav))}</ul></nav>);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[244px_minmax(0,1fr)]">
      {/* one menu in the DOM: the sidebar on wide screens; on phones and tablets the bottom tabs and their "More" sheet */}
      {desktop && <aside className="sticky top-0 hidden h-dvh flex-col gap-4 overflow-y-auto border-r border-line px-3 py-5 lg:flex" aria-label="Sidebar">
        <div className="px-2"><Brand to="/app" /></div>
        {nav()}
        <div className="mt-auto flex flex-col gap-3 border-t border-line px-2 pt-4"><Status /><Link to="/" className="inline-flex min-h-11 items-center gap-2 text-[15px] font-semibold text-muted hover:text-ink"><span aria-hidden>←</span> Back to site</Link></div>
      </aside>}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-line bg-paper/95 px-4 py-2 backdrop-blur lg:hidden">
          <Brand to="/app" /><span className="ml-auto"><Status /></span>
        </header>
        <main className="w-full max-w-[1240px] flex-1 px-4 pb-28 pt-6 sm:px-8 sm:pt-9 lg:pb-14"><Outlet /></main>
        <Foot />
      </div>
      {!desktop && <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-card/95 px-1 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur lg:hidden" aria-label="Tabs">
        {TABS.map(([to, label, icon]) => <NavLink key={to} to={to} end aria-current={active(to) ? 'page' : undefined} className={`grid min-h-12 justify-items-center gap-0.5 py-1 text-[13px] font-semibold ${active(to) ? 'text-signal' : 'text-muted'}`}><Icon name={icon} />{label}</NavLink>)}
        <button type="button" onClick={() => setOpen(true)} aria-label="More pages" aria-expanded={open} aria-haspopup="dialog" className="grid min-h-12 justify-items-center gap-0.5 py-1 text-[13px] font-semibold text-muted"><Icon name="more" />More</button>
      </nav>}
      {open && !desktop && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 lg:hidden" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="All pages" onClick={e => e.stopPropagation()} className="h-full w-[min(86vw,340px)] overflow-y-auto border-l border-line bg-card px-3 pb-6 pt-4">
            <div className="mb-3 flex items-center justify-between px-2"><Brand to="/app" /><button type="button" onClick={() => setOpen(false)} className="grid size-11 place-items-center rounded-xl hover:bg-raise" aria-label="Close"><Icon name="close" /></button></div>
            {nav(() => setOpen(false))}
            <div className="mt-5 flex flex-col gap-3 border-t border-line px-2 pt-4"><Status /><Link to="/" className="inline-flex min-h-11 items-center gap-2 font-semibold text-muted">← Back to site</Link></div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The landing gets the full width: a thin top bar, no sidebar. */
function LandingFrame() {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line/50 bg-paper/80 backdrop-blur">
        <div className="mx-auto flex max-w-[1320px] items-center gap-6 px-[var(--gut)] py-3">
          <Brand />
          <nav className="ml-auto hidden items-center gap-6 font-semibold text-muted md:flex" aria-label="Main"><Link to="/try" className="hover:text-ink">Watch a hire</Link><Link to="/w/me" className="hover:text-ink">Work a task</Link><Link to="/attack" className="hover:text-ink">Break it</Link><Link to="/judges" className="hover:text-ink">For judges</Link></nav>
          <Link to="/app" className="btn ml-auto inline-flex min-h-11 items-center rounded-full border-[1.5px] border-line px-4 text-[15px] font-semibold hover:border-control md:ml-0">Open the app</Link>
        </div>
      </header>
      <main><Outlet /></main>
      <Foot wide />
    </div>
  );
}
