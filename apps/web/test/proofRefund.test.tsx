import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Proof from '../src/pages/Proof';
import { PolicyTxs } from '../src/components/PolicyTxs';
import { attackCopy } from '../src/pages/Home';

const H = (c: string) => c.repeat(64);
const TASK = 'T-1111111111';
// a refunded custody v3 task, shaped like GET /proof/:id (fake hashes and accounts)
const refunded = {
  taskId: TASK, status: 'refunded', agentToken: '1716', ownerAccount: 'OWNER', worker: 'WORKER_ACCOUNT_1111111111111111111111111111111111', wage: '1.000000 EUDemo (test wage token)',
  escrow: { account: 'ESCROW', custodyVersion: 3, keys: 4, credentialThreshold: 4, keyRoles: { 0: 'worker', 1: 'workerB', 2: 'verifierA', 3: 'verifierB' }, design: '4 keys, NO hirer key (custody v3)' },
  txs: { deploy: { hash: H('1') }, fund: { hash: H('2') }, release: null, refund: { hash: H('3') }, anchor: null },
  identityAtRelease: null, hashes: { proofPlaintextSha256: null, proofCiphertextSha256: null, receiptSha256: null, anchoredData: null },
  signerSets: { release: [0, 1, 2, 3] }, receipt: null,
  policy: { contract: '<13232,0>', policyTaskId: '31', txs: { post: H('4'), workerRecord: null, accept: H('5'), submitProof: null, attest: H('6') }, decision: 'attest_refund', memo: `QHR3:${TASK}`, memoKind: 'refund', decidedBy: 'VERIFIER_ACCOUNT_111111111111111111111111111111111' },
  refundState: 'refunded', refundBlockedReason: null, sealed: 'sealed', limits: ['Testnet only.'],
  chain: { refundSignerSet: { blockHash: H('7'), senderKeyIndexes: [0, 1, 2, 3], sponsorKeyIndexes: [0] } },
};

afterEach(() => vi.unstubAllGlobals());

function renderProof(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === `/api/proof/${TASK}`) return new Response(JSON.stringify(body), { status: 200 });
    return new Response(JSON.stringify({ error: 'not_found', message: 'not in this test' }), { status: 404 });
  }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/proof/${TASK}`]}><Routes><Route path="/proof/:taskId" element={<Proof />} /></Routes></MemoryRouter></QueryClientProvider>);
}

describe('/proof of a refunded task', () => {
  it('the summary shows the refund, its memo and signer set, and hides the release rows', async () => {
    renderProof(refunded);
    const sum = await screen.findByRole('region', { name: 'Summary' });
    expect(sum).toHaveTextContent('Refunded.');
    expect(sum).toHaveTextContent('Refund');
    expect(sum).toHaveTextContent(`QHR3:${TASK}`);
    expect(within(sum).getByTestId('refund-signers')).toHaveTextContent('keys 0, 1, 2, 3');
    expect(within(sum).getAllByRole('link').map(a => a.getAttribute('href'))).toContain(`https://ccdexplorer.io/testnet/transaction/${H('3')}`);
    for (const gone of ['Release', 'Anchor', 'Signed proof', 'not yet', 'none yet']) expect(within(sum).queryByText(gone)).toBeNull();
  });
  it('the who panel says which verifier account decided and links the path to production', async () => {
    renderProof(refunded);
    const d = await screen.findByTestId('decided-by');
    expect(d).toHaveTextContent('Decided by verifier account');
    expect(d).toHaveTextContent('(team-run). Money moves only with all 4 keys.');
    expect(within(d).getByRole('link', { name: /Path to production/ }).getAttribute('href')).toMatch(/PATH_TO_PRODUCTION\.md#21-/);
  });
});

describe('PolicyTxs labels the decision by its kind', () => {
  it('a refund shows attest_refund and the refund memo, never attest_release or "Release memo"', () => {
    render(<MemoryRouter><PolicyTxs policy={refunded.policy as never} /></MemoryRouter>);
    const t = document.body.textContent ?? '';
    expect(t).toContain('attest_refund'); expect(t).toContain('Refund memo'); expect(t).toContain(`QHR3:${TASK}`);
    expect(t).not.toContain('attest_release'); expect(t).not.toContain('Release memo');
  });
  it('an older API answer without a decision field still labels a refunded task as a refund', () => {
    const { decision: _d, memoKind: _m, ...old } = refunded.policy;
    render(<MemoryRouter><PolicyTxs policy={old as never} refunded /></MemoryRouter>);
    expect(document.body.textContent).toContain('attest_refund');
    expect(document.body.textContent).not.toContain('Release memo');
  });
  it('a release keeps attest_release and the release memo', () => {
    render(<MemoryRouter><PolicyTxs policy={{ ...refunded.policy, decision: 'attest_release', memo: `HND1A:${H('6')}`, memoKind: 'release' } as never} /></MemoryRouter>);
    expect(document.body.textContent).toContain('attest_release'); expect(document.body.textContent).toContain('Release memo');
  });
});

describe('home attack line', () => {
  it('reads "N of N checks behaved as expected (X node refusals, Y API checks)"', () => {
    expect(attackCopy({ run: 49, passed: 49, nodeRefusals: 43, apiChecks: 6 })).toBe('49 of 49 checks behaved as expected (43 node refusals, 6 API checks)');
    expect(attackCopy({ run: 3, passed: 2 })).toBe('2 of 3 checks behaved as expected');
    expect(attackCopy(null)).toBe('attack checks not run yet');
  });
});

describe('one step model on the pages of this batch', () => {
  it('no "Ten steps" or "steps done" (5 user steps; the run logs 11 actions, never called steps)', () => {
    for (const f of ['pages/Try.tsx', 'pages/Home.tsx', 'pages/Proof.tsx', 'pages/Verdict.tsx', 'components/PolicyTxs.tsx']) {
      const src = readFileSync(resolve(__dirname, '../src', f), 'utf8');
      expect(src, f).not.toMatch(/Ten steps|steps done/);
    }
  });
});
