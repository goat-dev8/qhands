import { useEffect, useState } from 'react';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { useDemoStatus, useLatest } from '../lib/live';
import { MOCK } from '../lib/api';
import { Tag } from './ui';
import { Icon, Logo } from './Logo';

/** True on the public free-tier deployment, false when served from this machine. */
const HOSTED = typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

const NAV = [['/', 'Home', 'home', ''], ['/try', 'Quick demo', 'run', 'no wallet'], ['/w/me', 'Real run', 'wallet', 'your Concordium Wallet'], ['/w', 'Tasks near you', 'pin', ''], ['/attack', 'Try to break it', 'keys', '']] as const;
const PROOF = [['/judges', 'For judges', 'judge', ''], ['/roadmap', 'Roadmap', 'road', '']] as const;
const TABS = [['/', 'Home', 'home'], ['/try', 'Demo', 'run'], ['/w/me', 'Real run', 'wallet'], ['/w', 'Tasks', 'pin'], ['/attack', 'Break it', 'keys']] as const;
type Item = readonly [string, string, string, string];
/** Proof items that point at real records: the team agent's console and the newest task's proof page, when the API reports them. */
function useProofNav(): Item[] {
  const st = useDemoStatus(); const latest = useLatest();
  const out: Item[] = [];
  if (st.data?.team.agentToken) out.push([`/agents/${st.data.team.agentToken}`, 'Agent console', 'agent', `agent #${st.data.team.agentToken}, team demo`]);
  if (latest.data?.id) out.push([`/proof/${latest.data.id}`, 'Latest proof', 'proof', latest.data.id]);
  return [...out, ...PROOF];
}

const TestnetTags = () => (
  <>
    <Tag kind="testnet" title="Everything here runs on the Concordium TESTNET. EUDemo is a test token, not money.">Testnet · EUDemo test token</Tag>
    {HOSTED && <Tag kind="neutral" title="Hosted on free plans: the services sleep when idle, so the first request after a pause can take about a minute.">Testnet · free tier · may cold-start</Tag>}
    {MOCK && <Tag kind="recorded" title="The API is replaced by recorded data">Mock API mode</Tag>}
  </>
);
const Fine = () => (
  <p className="text-[13px] leading-relaxed text-muted">
    Concordium <strong className="text-ink">testnet</strong> only. No mainnet, no real funds. Hosted on free plans (testnet · free tier · may cold-start: the first request after a pause can take about a minute). Accounts marked <strong className="text-ink">TEAM DEMO</strong> are run by the team and are not identity verification. Live today: <strong className="text-ink">Verify &amp; Access</strong> ran once through a real Browser Wallet on a team test account (<Link className="underline" to="/judges">transactions on the judges page</Link>). No outside users yet.
    {' '}<Link className="underline" to="/judges">What is real / what is test</Link>
  </p>
);
const Brand = () => <Link to="/" className="inline-flex items-center gap-2.5 font-display text-[21px] font-extrabold tracking-[-0.04em] [font-stretch:118%]" aria-label="QHands, home"><Logo />QHands</Link>;

export function Layout() {
  const { pathname } = useLocation();
  if (pathname === '/') return <LandingFrame />;
  const proof = useProofNav();
  const [more, setMore] = useState(false);
  useEffect(() => { setMore(false); }, [pathname]);
  useEffect(() => { if (!more) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMore(false); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [more]);
  const item = ([to, label, icon, sub]: Item) => (
    <NavLink key={to} to={to} end className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 font-semibold ${isActive ? 'bg-raise text-ink shadow-[inset_3px_0_0_var(--color-signal)]' : 'text-muted hover:text-ink'}`}><Icon name={icon} /><span className="min-w-0 leading-tight">{label}{sub && <span className="block truncate text-[12.5px] font-normal text-dim">{sub}</span>}</span></NavLink>
  );
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[244px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-1 border-r border-line px-3 py-5 lg:flex" aria-label="App">
        <div className="px-2 pb-5"><Brand /></div>
        <nav className="flex flex-col gap-1" aria-label="Main">{NAV.map(item)}<p className="mx-3 mb-1 mt-5 text-[13px] text-dim">Proof</p>{proof.map(item)}</nav>
        <div className="mt-auto flex flex-col items-start gap-2 border-t border-line px-2 pt-4"><TestnetTags /><Link to="/" className="text-sm text-muted underline">Back to the site</Link></div>
      </aside>
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-paper/95 px-4 py-2 backdrop-blur lg:hidden">
          <Brand /><div className="ml-auto flex flex-wrap justify-end gap-1.5"><TestnetTags /></div>
        </header>
        <main className="w-full max-w-[1240px] flex-1 px-4 pb-28 pt-6 sm:px-8 sm:pt-9 lg:pb-14"><Outlet /></main>
        <footer className="max-w-[1240px] border-t border-line px-4 py-6 pb-28 sm:px-8 lg:pb-6"><Fine /></footer>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-line bg-card/95 px-1 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur lg:hidden" aria-label="Tabs">
        {TABS.map(([to, label, icon]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `grid min-h-12 justify-items-center gap-0.5 py-1 text-[11.5px] font-semibold ${isActive ? 'text-signal' : 'text-muted'}`}><Icon name={icon} />{label}</NavLink>)}
        <button type="button" onClick={() => setMore(true)} aria-expanded={more} aria-haspopup="dialog" className={`grid min-h-12 justify-items-center gap-0.5 py-1 text-[11.5px] font-semibold ${more ? 'text-signal' : 'text-muted'}`}><Icon name="more" />More</button>
      </nav>
      {more && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60 lg:hidden" onClick={() => setMore(false)}>
          <div role="dialog" aria-modal="true" aria-label="All pages" onClick={e => e.stopPropagation()} className="max-h-[80dvh] w-full overflow-y-auto rounded-t-3xl border border-line bg-card px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
            <div className="mb-2 flex items-center justify-between px-3"><p className="headline text-[22px]">All pages</p><button type="button" onClick={() => setMore(false)} className="min-h-11 min-w-11 rounded-lg text-lg font-bold hover:bg-raise" aria-label="Close">✕</button></div>
            <nav className="flex flex-col gap-1" aria-label="All pages">{NAV.map(item)}<p className="mx-3 mb-1 mt-4 text-[13px] text-dim">Proof</p>{proof.map(item)}</nav>
          </div>
        </div>
      )}
    </div>
  );
}

/** The landing page gets the full width: no sidebar, a thin top bar. */
function LandingFrame() {
  return (
    <div className="min-h-dvh">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 px-[clamp(18px,3.4vw,48px)] py-4">
        <Brand />
        <nav className="ml-auto hidden items-center gap-6 font-semibold text-muted md:flex" aria-label="Main">
          <Link to="/try" className="hover:text-ink">Quick demo</Link><Link to="/w/me" className="hover:text-ink">Real run</Link><Link to="/w" className="hover:text-ink">Tasks near you</Link><Link to="/attack" className="hover:text-ink">Try to break it</Link><Link to="/judges" className="hover:text-ink">For judges</Link>
        </nav>
        <div className="flex flex-wrap gap-1.5 max-md:ml-auto"><TestnetTags /></div>
      </header>
      <main><Outlet /></main>
      <footer className="border-t border-line px-[clamp(18px,3.4vw,48px)] py-7"><div className="max-w-4xl"><Fine /></div></footer>
    </div>
  );
}
