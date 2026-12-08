import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fx from './uxFixtures.json';
import { STATUS_BLOCK_CLASS } from '../src/components/ux/StatusBlock';
import { taskLabel, publicTitle } from '../src/components/ux/taskLabel';
import { flagLine } from '../src/pages/Audit';
import { NoSecret } from '../src/pages/Phone';
import { Fold } from '../src/design/blocks';

vi.mock('../src/components/MapView', () => ({ default: () => <div data-testid="map" /> }));

type Routes = Record<string, unknown>;
function stubApi(routes: Routes) {
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const path = String(u).replace(/^\/api/, '').split('?')[0];
    return path in routes ? new Response(JSON.stringify(routes[path]), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
  }));
}
function mount(path: string, pattern: string, el: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><Routes><Route path={pattern} element={el} /></Routes></MemoryRouter></QueryClientProvider>);
}
function phone(desktop: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: desktop, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
}
class IO { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
beforeEach(() => { vi.stubGlobal('IntersectionObserver', IO); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('status pill on the judge path', () => {
  it('renders as a full-width block, not an inline pill', () => {
    expect(STATUS_BLOCK_CLASS).toMatch(/!flex\b/);
    expect(STATUS_BLOCK_CLASS).toMatch(/\bw-full\b/);
  });
});

describe('evidence disclosure', () => {
  it('is closed by default', () => {
    render(<Fold title="All evidence"><p>card body</p></Fold>);
    expect(screen.queryByText('card body')).not.toBeVisible();
  });
});

describe('task labels', () => {
  const t = (status: string, fund: { hash: string } | null, deadline = '2026-12-01T00:00:00Z') => ({ status, deadline, txs: { fund } });
  it('a task never funded and past its deadline reads stale, never funded', () => {
    expect(taskLabel(t('accepted', null), Date.parse('2026-12-09T00:00:00Z'))).toMatch(/stale, never funded/);
  });
  it('an accepted task before its deadline with no fund says the wage is not locked yet', () => {
    expect(taskLabel(t('accepted', null, '2027-01-01T00:00:00Z'), Date.parse('2026-12-09T00:00:00Z'))).toMatch(/wage not locked yet/);
  });
  it('a funded released task keeps its status', () => {
    expect(taskLabel(t('released', { hash: 'ab'.repeat(32) }), Date.parse('2026-12-09T00:00:00Z'))).toMatch(/released/);
  });
  it('public titles drop parenthesised notes and stay within 80 characters', () => {
    expect(publicTitle(fx.refunded.question)).toBe('No-show test: nobody will submit a proof for this task.');
    expect(publicTitle('x'.repeat(200)).length).toBeLessThanOrEqual(80);
  });
});

describe('/app door', () => {
  it('shows no stuck "Step 5 of 5" stepper when nothing is in progress, and links a finished hire', async () => {
    stubApi({ '/agents/1716': { agentToken: '1716', tasks: [fx.released] } });
    const { default: Overview } = await import('../src/pages/Overview');
    mount('/app', '/app', <Overview />);
    expect(await screen.findByText(/See a finished hire/)).toBeInTheDocument();
    expect(screen.queryByText(/Step 5 of 5/)).toBeNull();
    expect(screen.getByTestId('hire-steps')).toBeInTheDocument();
    expect(screen.getByTestId('door-agent').getAttribute('href')).toBe(`/proof/${fx.released.id}`);
  });
});

describe('/revoke', () => {
  it('is named as a replay from chain', async () => {
    stubApi({});
    const { default: Revoke } = await import('../src/pages/Revoke');
    mount('/revoke', '/revoke', <Revoke />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/replayed/i);
    for (const b of screen.queryAllByRole('button')) expect(b.textContent ?? '').not.toMatch(/^(Revoke|Expire|Run)\b/);
  });
});

describe('/p/:sid without a secret', () => {
  it('shows one calm card with a way out, no alert and no stepper', async () => {
    stubApi({});
    const { default: Phone } = await import('../src/pages/Phone');
    mount('/p/abc123', '/p/:sid', <Phone />);
    expect(screen.getByTestId('phone-no-secret')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Step \d of \d/)).toBeNull();
    expect(screen.getByRole('link', { name: /judge path/i }).getAttribute('href')).toBe('/judges');
  });
  it('the card itself has no alert role', () => {
    render(<MemoryRouter><NoSecret /></MemoryRouter>);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('closed worker task', () => {
  for (const k of ['released', 'refunded'] as const) {
    it(`a ${k} task shows "see proof", no wallet step and no red banner`, async () => {
      const task = fx[k];
      stubApi({ [`/tasks/${task.id}`]: { task } });
      const { default: WorkerTask } = await import('../src/pages/WorkerTask');
      mount(`/w/task/${task.id}`, '/w/task/:id', <WorkerTask />);
      const status = await screen.findByTestId('closed-status');
      expect(status.textContent).toMatch(new RegExp(`${k === 'released' ? 'Released' : 'Refunded'} · see proof`));
      expect(within(status).getByRole('link').getAttribute('href')).toBe(`/proof/${task.id}`);
      expect(screen.queryByText(/Connect wallet/)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      const h1 = screen.getByRole('heading', { level: 1 }).textContent ?? '';
      expect(h1.length).toBeLessThanOrEqual(80);
      expect(h1).not.toMatch(/\(/);
    });
  }
});

describe('audit header', () => {
  it('the flagged count in the line equals watcher.flagged and splits task-book from outside escrows', () => {
    const d = fx.audit as unknown as Parameters<typeof flagLine>[0];
    const line = flagLine(d);
    expect(line.startsWith(`${fx.audit.watcher.flagged} flagged`)).toBe(true);
    const inBook = fx.audit.watcher.flaggedOutflows.filter((f: { task?: string | null }) => !!f.task).length;
    if (inBook) expect(line).toMatch(new RegExp(`${inBook} from`));
    expect(line).toMatch(/reconcile/);
  });
  it('says 0 flagged plainly when nothing is flagged', () => {
    const d = { ...fx.audit, watcher: { ...fx.audit.watcher, flagged: 0, flaggedOutflows: [] } } as unknown as Parameters<typeof flagLine>[0];
    expect(flagLine(d)).toMatch(/^0 flagged; /);
  });
});

describe('one menu per screen', () => {
  for (const [desktop, w] of [[false, 390], [true, 1440]] as const) {
    it(`renders exactly one navigation menu at ${w}`, async () => {
      phone(desktop); stubApi({});
      const { Layout } = await import('../src/components/Layout');
      render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/judges']}><Routes><Route element={<Layout />}><Route path="/judges" element={<p>page</p>} /></Route></Routes></MemoryRouter></QueryClientProvider>);
      const navs = document.body.querySelectorAll('nav');
      const visible = [...navs].filter(n => !n.closest('footer'));
      expect(visible.length).toBe(1);
      expect(screen.queryByRole('button', { name: /open menu|menu$/i })).toBeNull();
    });
  }
});

describe('step wording', () => {
  it('the judge path no longer says "Ten steps" or "steps done"', () => {
    for (const f of ['src/pages/Judges.tsx', 'src/pages/Overview.tsx', 'src/pages/WorkerTask.tsx']) {
      expect(readFileSync(join(__dirname, '..', f), 'utf8')).not.toMatch(/Ten steps|steps done/);
    }
  });
});
