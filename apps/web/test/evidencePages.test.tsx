import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WalletRun } from '../src/components/WalletRun';
import { PolicyTxs } from '../src/components/PolicyTxs';
import { WalletInstall, WALLET_STORE_URL } from '../src/components/WalletInstall';
import { WALLET_RUN } from '../src/lib/walletRun';
import { plainCopy } from '../src/lib/copy';

const wrap = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('the real Browser Wallet run', () => {
  it('links all five transactions to the explorer, names the worker and says honestly what it is not', () => {
    wrap(<WalletRun />);
    const hrefs = screen.getAllByRole('link').map(a => a.getAttribute('href') ?? '');
    for (const h of ['543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b', 'c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7', '48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e', 'bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d', 'f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162'])
      expect(hrefs).toContain(`https://ccdexplorer.io/testnet/transaction/${h}`);
    expect(WALLET_RUN.steps).toHaveLength(5);
    const t = document.body.textContent ?? '';
    expect(t).toContain('39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3'); expect(t).toContain('residence US, valid to 2027-03-04'); expect(t).toContain('0 CCD');
    expect(t).toMatch(/TEAM DEMO account/); expect(t).toMatch(/live-camera proof step was\s*not done/);
    expect(t).not.toMatch(/receipt/i);
  });
});

describe('the contract decision', () => {
  it('links every policy transaction that exists and says "not sent" for the others', () => {
    wrap(<PolicyTxs policy={{ contract: '<13232,0>', policyTaskId: '5', txs: { post: 'a'.repeat(64), accept: { hash: 'b'.repeat(64) }, workerRecord: null }, memo: null }} />);
    const list = screen.getByTestId('policy-txs');
    expect(within(list).getAllByRole('link')).toHaveLength(2);
    expect(within(list).getAllByText('not sent for this task')).toHaveLength(3);
    expect(document.body.textContent).toContain('<13232,0>');
  });
});

describe('no wallet installed', () => {
  it('shows the official install links', () => {
    render(<WalletInstall />);
    const d = screen.getByTestId('wallet-install');
    expect(within(d).getByRole('link', { name: /Chrome Web Store/ }).getAttribute('href')).toBe(WALLET_STORE_URL);
    expect(within(d).getByRole('link', { name: /setup guide/ }).getAttribute('href')).toMatch(/^https:\/\/docs\.concordium\.com\//);
  });
});

describe('public wording', () => {
  it('keeps internal names out of what people read', () => {
    const t = plainCopy('Agent + worker without the verifier is rejected (fix for the FEAS H3 hole); gowe accounts; gowe-derived accounts; m1-run-2026-12-03T23-45-08-950Z.json (sponsor spent 43.40 CCD)');
    expect(t).not.toMatch(/FEAS|gowe|m1-run|sponsor spent/);
  });
});
