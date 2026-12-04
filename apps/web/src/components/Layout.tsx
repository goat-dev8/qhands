import { NavLink, Outlet, Link } from 'react-router-dom';
import { MOCK } from '../lib/api';
import { Tag } from './ui';

/** True on the public free-tier deployment, false when served from this machine. */
const HOSTED = typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

const NAV = [['/try', 'Try'], ['/attack', 'Attack'], ['/w', 'Workers'], ['/judges', 'Judges']] as const;
export function Layout() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 sm:px-6">
      <header className="sticky top-0 z-30 -mx-4 border-b border-line bg-paper/95 px-4 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <Link to="/" className="font-display text-xl font-bold tracking-tight" aria-label="QHands, home">QHands</Link>
          <Tag kind="testnet" title="Everything here runs on the Concordium TESTNET. EUDemo is a test token, not money.">Testnet · EUDemo test token</Tag>
          {HOSTED && <Tag kind="neutral" title="Hosted on free plans: the services sleep when idle, so the first request after a pause can take about a minute.">Testnet · free tier · may cold-start</Tag>}
          {MOCK && <Tag kind="recorded" title="The API is replaced by recorded data">Mock API mode</Tag>}
          <nav className="ml-auto flex gap-1 overflow-x-auto" aria-label="Main">
            {NAV.map(([to, label]) => (
              <NavLink key={to} to={to} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-semibold ${isActive ? 'bg-ink text-paper' : 'text-ink hover:bg-ink-tint'}`}>{label}</NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="flex-1 py-6 sm:py-10"><Outlet /></main>
      <footer className="border-t border-line py-6 text-xs text-muted">
        Concordium <strong>testnet</strong> only. No mainnet, no real funds. Hosted on free plans (testnet · free tier · may cold-start: the first request after a pause can take about a minute). Accounts marked <strong>TEAM DEMO</strong> are run by the team. Worker verification is a <strong>DEV allow-list</strong> until Verify &amp; Access V1 is wired (M3).
        {' '}<Link className="underline" to="/judges">What is real / what is test</Link>
      </footer>
    </div>
  );
}
