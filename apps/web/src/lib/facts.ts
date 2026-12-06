/** Facts shared by the funnel pages. One place for the agent tokens and addresses so no page repeats (and disagrees about) them. */
export const AGENTS = {
  '1716': { token: '1716', address: 'JyP9XHSN14FyNf5JMmunJ', name: 'QHands (hirer agent)', card: 'https://qhands.vercel.app/agents/1716/agent-card-v3.json' },
  '1722': { token: '1722', address: 'JyP9XQ1FbDFYMQW1zcZx1', name: 'QHands reference worker agent', card: '' },
} as const;
export const TEAM_RUN = 'Team-run agent, not an outside user';
export const VERIFIER_B_URL = 'https://qhands-verifier-b.vercel.app/api/health';
export const E4B_TX = '7af72bfe6535f6b08f16808e1919fba4430ebb00e2fab40043529c0f18012401';
export const POLICY_INSTANCES = { current: '13232', previous: '13225' } as const;
export const REGISTRY = '12802';
export const explorerInstance = (index: string) => `https://ccdexplorer.io/testnet/instance/${index}/0`;
export const explorerAccount = (a: string) => `https://ccdexplorer.io/testnet/account/${a}`;

