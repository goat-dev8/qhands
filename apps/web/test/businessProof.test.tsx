import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BusinessProofBlock } from '../src/components/BusinessProofCard';
import { signMessageWithWallet } from '../src/lib/wallet';

const OWNER = '3a822ptQnnBtA1pDqWqE9iJd4hRPLrJmfgrRsoFVaJ8pXrHx1A', BIZ = '4o7cu7dRyvKkUGUXdaS6L4JvjbqrvwTshHxDxhNwLBoZs8Q8ob';
const tx = (c: string) => ({ hash: c.repeat(64), explorer: 'https://ccdexplorer.io/testnet/transaction/' + c.repeat(64) });
const proof = { owner: OWNER, businessAccount: BIZ, legalName: 'QHands', legalCountry: 'DK', issuerIdp: 2, issuer: 'Test IDP (Business), identity provider 2 on testnet: it issues simulated business identities for testing.', simulatedIdentity: true,
  vraTx: tx('a'), vaaTx: tx('b'), bindingTx: tx('c'), bindingHash: 'd'.repeat(64), designation: { message: 'QHands business owner designation v1', signature: { 0: { 0: 'e'.repeat(128) } }, signedBy: OWNER, check: 'verifyMessageSignature' },
  validUntil: '2027-03-01T00:00:00Z', expired: false, at: '2026-12-05T00:00:00Z', what: 'The registry owner account of this agent signed a designation.' };

describe('business owner proof block', () => {
  it('shows the legal name, both accounts, the three anchors and an honest simulated-identity label', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ token: '1716', registryOwner: OWNER, designation: null, businessProof: proof }), { status: 200 })));
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BusinessProofBlock token="1716" /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('QHands')).toBeInTheDocument();
    expect(screen.getByText(/testnet · simulated business identity/)).toBeInTheDocument();
    expect(screen.getByText(/not checked against a company register/)).toBeInTheDocument();
    for (const l of ['VRA', 'VAA', 'QHB1 binding']) expect(screen.getByRole('link', { name: new RegExp(l) })).toBeInTheDocument();
  });
  it('says plainly when there is no business proof yet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ token: '1716', registryOwner: OWNER, designation: null, businessProof: null }), { status: 200 })));
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BusinessProofBlock token="1716" /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText(/no business proof yet/)).toBeInTheDocument();
  });
});

describe('owner designation signature in the wallet', () => {
  it('asks the wallet to sign the exact message with the owner account, after checking the site is connected to it', async () => {
    const calls: unknown[][] = [];
    const provider = { getMostRecentlySelectedAccount: async () => OWNER, requestAccounts: async () => [OWNER, BIZ], signMessage: async (...a: unknown[]) => { calls.push(a); return { 0: { 0: 'f'.repeat(128) } }; } };
    expect(await signMessageWithWallet(OWNER, 'hello', provider)).toEqual({ 0: { 0: 'f'.repeat(128) } });
    expect(calls).toEqual([[OWNER, 'hello']]);
    const other = { ...provider, requestAccounts: async () => [BIZ] };
    await expect(signMessageWithWallet(OWNER, 'hello', other)).rejects.toThrow(/not 3a822ptQ/);
  });
});
