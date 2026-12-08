import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createHash } from 'node:crypto';

const wallet = vi.hoisted(() => ({ anchor: vi.fn() }));
vi.mock('../src/lib/wallet', async orig => ({ ...(await orig<typeof import('../src/lib/wallet')>()), anchorConsentWithWallet: wallet.anchor }));
import Consent from '../src/pages/Consent';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A';
const q = { v: 1, kind: 'hire_human', agentToken: '1716', task: 'Is the cafe open? @ Cafe Ruby 55.6761,12.5683 r=300m', wageMicro: '2000000', worker: 'verified human near the place', deadline: '2026-12-10T10:00:00.000Z' };
const canonical = JSON.stringify(Object.fromEntries(Object.keys(q).sort().map(k => [k, (q as Record<string, unknown>)[k]])));
const h = createHash('sha256').update(canonical).digest('hex');
const TX = 'ab'.repeat(32);

function api(o: { check?: number } = {}) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url.endsWith('/consent/questions')) return new Response(JSON.stringify({ required: true, question: q, canonical, questionHash: h, anchorDataHex: Buffer.from('QHC1').toString('hex') + h, owner: OWNER }), { status: 200 });
    if (url.endsWith('/consent/check')) return new Response(JSON.stringify(o.check === 403 ? { error: 'consent_wrong_signer', message: 'the anchor was not sent from the agent owner account' } : { ok: true, consumed: false }), { status: o.check ?? 200 });
    return new Response('{}', { status: 404 });
  }));
  return calls;
}

describe('/consent: anchor on chain from the Browser Wallet', () => {
  beforeEach(() => { window.location.hash = '#' + Buffer.from(JSON.stringify(q)).toString('base64url'); wallet.anchor.mockReset(); });
  it('shows both ways to approve', () => {
    api(); render(<Consent />);
    expect(screen.getByRole('button', { name: 'Approve with Concordium Wallet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anchor on chain from my wallet' })).toBeInTheDocument();
  });
  it('anchors from the owner account, checks it on chain without using it up, and shows the tx with the approved wording', async () => {
    const calls = api(); wallet.anchor.mockResolvedValue(TX);
    render(<Consent />); fireEvent.click(screen.getByRole('button', { name: 'Anchor on chain from my wallet' }));
    expect(await screen.findByText('Anchored and verified on chain')).toBeInTheDocument();
    expect(wallet.anchor).toHaveBeenCalledWith(OWNER, Buffer.from('QHC1').toString('hex') + h);
    expect(screen.getByText(/Approved from the owner account in the Concordium Browser Wallet/)).toBeInTheDocument();
    expect(screen.getByTestId('consent-tx')).toHaveAttribute('href', `https://ccdexplorer.io/testnet/transaction/${TX}`);
    expect(calls.some(c => c.endsWith('/consent/redeem'))).toBe(false);
  });
  it('a rejected wallet popup anchors nothing and offers a retry', async () => {
    const calls = api(); wallet.anchor.mockRejectedValue(new Error('User rejected the request'));
    render(<Consent />); fireEvent.click(screen.getByRole('button', { name: 'Anchor on chain from my wallet' }));
    expect(await screen.findByText(/nothing was anchored\. Press "Anchor on chain from my wallet" to try again/)).toBeInTheDocument();
    expect(screen.queryByTestId('consent-tx')).toBeNull();
    expect(calls.some(c => c.endsWith('/consent/check'))).toBe(false);
    expect(screen.getByRole('button', { name: 'Anchor on chain from my wallet' })).not.toBeDisabled();
  });
  it('a server question that differs from the page is refused before the wallet is asked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ canonical: canonical.replace('2000000', '9000000'), questionHash: h, anchorDataHex: Buffer.from('QHC1').toString('hex') + h, owner: OWNER }), { status: 200 })));
    render(<Consent />); fireEvent.click(screen.getByRole('button', { name: 'Anchor on chain from my wallet' }));
    expect(await screen.findByText(/not the question on this page/)).toBeInTheDocument();
    expect(wallet.anchor).not.toHaveBeenCalled();
  });
  it('a refused on-chain check is shown by its reason', async () => {
    api({ check: 403 }); wallet.anchor.mockResolvedValue(TX);
    render(<Consent />); fireEvent.click(screen.getByRole('button', { name: 'Anchor on chain from my wallet' }));
    expect(await screen.findByText(/not sent from the agent owner account/)).toBeInTheDocument();
    expect(screen.getByText('Anchor sent')).toBeInTheDocument();
  });
});
