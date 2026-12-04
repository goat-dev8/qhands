/** The one real Concordium Browser Wallet run on production: Verify & Access V1, then a wallet-signed sponsored accept. Every hash resolves on the testnet explorer. */
export const WALLET_RUN = {
  taskId: 'T-6b49fdfa8c',
  worker: '39HkWKUNGtTYQajjHY9MQA8yW1emTeRQ9K5xGoTu61PryFBum3',
  steps: [
    { key: 'request', label: 'V1 request anchor', hash: '543bc1c7fad6554c6324b9d015f79566402ea685e0660c29c4108b8489f5cb0b', note: 'The verifier anchored the request: 18+ and the country of residence revealed.' },
    { key: 'audit', label: 'Audit anchor', hash: 'c866dd33db92e66cca8dc5fdac5d1c58b28764974a35b7585f36ff53bc1010f7', note: 'Anchored after the wallet presentation was checked.' },
    { key: 'record', label: 'record_worker', hash: '48fa93d5655a6a4c36c1fac877ed46495a9ca13aa7cb43b4ba3a2e8e3640f07e', note: 'The contract holds the worker record: residence US, valid to 2027-03-04.' },
    { key: 'accept', label: 'Accept, signed in the wallet', hash: 'bbedea410696c5ce15972b70531d4ec650f75ca52bf88ee6884caec0b565d57d', note: 'Sponsored: the worker account holds 0 CCD, QHands paid the fee.' },
    { key: 'fund', label: 'Escrow funded', hash: 'f637c33cef10990431e8af0f60b1e5868944535246b1d63dc169c7d1f89df162', note: 'The wage was locked on task T-6b49fdfa8c after the accept.' },
  ],
} as const;
