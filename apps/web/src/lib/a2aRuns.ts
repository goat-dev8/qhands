/** Real agent-to-agent testnet transactions, recorded in evidence/. Both sides are TEAM agents (1716 and 1722); none is a third-party run. */
export const A2A_RUNS = [
  { key: 'mcp', label: 'Hosted MCP hire_agent: 1716 pays 1722 for a document-hash check', at: '2026-12-04 19:11 UTC', hash: '7bb659f0a5bbdacb4a102df215ed28543da7276112c1ef1a28c31399f0a72cfd', file: 'mcp-hosted-hire-agent-2026-12-04T19-11Z.json' },
  { key: 'reverse', label: '1722 pays 1716 for its paid service (1716 is paid)', at: '2026-12-04 19:06 UTC', hash: '0deb010609e38c68bc22d4137289b0078cb5d12219f440a406d553020cb31b87', file: 'a2a-2026-12-04T19-06-12-789Z-x402-qhands-gets-paid.json' },
  { key: 'hosted', label: 'x402 on the hosted API: 1716 pays 1722', at: '2026-12-04 18:56 UTC', hash: 'bafd0af22a06c7ff103b84dd4cf88d5a05305884cd3fd05bba321e87c34f09c2', file: 'a2a-2026-12-04T18-56-02-359Z-x402-agent-to-agent-hosted.json' },
  { key: 'consent', label: 'Owner-consent anchor: the question the owner approved, anchored before the payment', at: '2026-12-04 04:40 UTC', hash: '264b335c963c768eb62d8766c01d96b27e86393919f19444b1f95da5040e3993', file: 'a2a-2026-12-04T04-40-11-042Z-owner-consent.json' },
] as const;
export const explorerTx = (h: string) => `https://ccdexplorer.io/testnet/transaction/${h}`;
