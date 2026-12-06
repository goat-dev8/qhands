import type { WhoIsBehind, PolicyCallParams, PolicyTx, PolicyTask, PolicyWorker, PolicyRead, BadgeReport, EdKey, KeySigner, PreparedEscrow, CreatedAccount, TransferParams, TxResult, SignerSet, AnchorReadback } from '@qhands/chain';

export interface RegistryPort {
  /** Chain read (authority): registry contract, last finalized block, card hash. */
  checkBadge(token: string): Promise<BadgeReport>;
  /** One call to Concordium's hosted registry MCP (convenience) plus the chain read above (authority). Optional in tests. */
  whoIsBehind?(token: string): Promise<WhoIsBehind>;
}

export interface WorkerCheck { ok: boolean; level: 'DEV' | 'V1'; label: string; reason?: string }
/** M1 implements DevVerifier (labelled DEV). M2 will implement V&A V1 (18+, country of residence) behind the same interface. */
export interface WorkerVerifier { verify(workerAccount: string): Promise<WorkerCheck> }

export interface TransferSummary { ok: boolean; transfers: { from: string; to: string; amountMicro: string; tokenId: string }[]; type: string; rejectReason: string | null }
export interface EscrowStructure { accountThreshold: number; credentialThreshold: number; keyIndexes: number[]; keys: Record<number, string>; ccdMicro: string }

/** Everything the API needs from the chain. The real adapter wraps @qhands/chain, tests use an in-memory fake. */
export interface ChainPort {
  /** `taskId` lets a remote escrow factory hand out exactly one index per task. */
  allocateCredNumber(taskId?: string): Promise<number>;
  newKey(): EdKey;
  /** Verifies a signMessage signature against the account's on-chain keys. */
  verifyControl(account: string, message: string, signature: unknown): Promise<{ ok: boolean; reason?: string }>;
  /** Address of the escrow account that credential number `credNumber` will create (it does not depend on the keys). */
  escrowAddressFor(credNumber: number): Promise<string>;
  prepareEscrow(o: { agentPublicKey?: string; workerPublicKey: string; workerPublicKeyB?: string; verifierA: Pick<EdKey, 'publicKey'>; verifierB: Pick<EdKey, 'publicKey'>; credNumber: number; taskId?: string }): Promise<PreparedEscrow>;
  submitEscrow(prep: PreparedEscrow, sigs: { agent?: string; worker: string; verifierA: string; verifierB: string; workerB?: string }): Promise<CreatedAccount>;
  /** Custody v2: the sponsor account every sponsored transfer names (fixed inside the worker-pre-signed refund). */
  sponsorAddress?(): Promise<string>;
  ensureAllowListed(address: string): Promise<{ alreadyListed: boolean }>;
  isAllowListed(address: string): Promise<boolean>;
  prepareTransfer(o: { sender: string; recipient: string; micro: bigint; numSignatures: number; memo?: string }): Promise<TransferParams>;
  transferDigest(p: TransferParams): Promise<string>;
  submitTransfer(p: TransferParams, signers: KeySigner[], ctx: { agentId?: string; workerId?: string }): Promise<TxResult>;
  anchor(sha256hex: string, ctx: { agentId?: string; workerId?: string }): Promise<{ tx: TxResult; dataHex: string }>;
  /** Optional: sponsored RegisterData with an arbitrary payload (used for the daily history root "QH1R"). */
  anchorRaw?(dataHex: string, ctx: { agentId?: string; workerId?: string }): Promise<{ tx: TxResult; dataHex: string }>;
  readAnchor(txHash: string, expectedDataHex: string): Promise<AnchorReadback>;
  readTransfer(txHash: string): Promise<TransferSummary>;
  readSignerSet(txHash: string): Promise<SignerSet | null>;
  readEscrowStructure(address: string): Promise<EscrowStructure>;
  /** Optional read-only balance read (CCD and EUDemo) used by the web app. */
  accountState?(address: string): Promise<{ exists: boolean; ccdMicro: bigint; eudemoMicro: bigint; allowListed: boolean }>;
}

/**
 * On-chain facts and the agent/worker transactions on qhands_policy. The API prepares and sponsors them; the account owners sign remotely.
 * Absent port = the M1 behaviour (no contract).
 */
export interface PolicyPort {
  prepareCall(o: { sender: string; method: string; paramHex: string }): Promise<PolicyCallParams>;
  digest(p: PolicyCallParams): Promise<string>;
  /** Sends the sponsored call with the sender's signature (key index 0). A contract reject comes back as ok=false with the reject name. */
  submit(p: PolicyCallParams, senderSignatureHex: string, digest: string): Promise<PolicyTx>;
  /** Dry run of an entrypoint as `sender`: what the contract would answer right now, with no transaction. */
  preflight(o: { sender: string; method: string; paramHex: string }): Promise<{ ok: boolean; reject: string | null }>;
  viewTask(id: string): Promise<PolicyRead<PolicyTask>>;
  viewWorker(account: string): Promise<PolicyRead<PolicyWorker>>;
  readTx(hash: string): Promise<PolicyTx>;
  /** Wallet path: the call, already signed by the sponsor, as Transaction JSON for the user's wallet (sendSponsoredTransaction). */
  sponsorForWallet?(p: PolicyCallParams): Promise<string>;
  /** Waits until a transaction sent by someone else is finalized and reads it. */
  waitTx?(hash: string): Promise<PolicyTx>;
  /** The account that holds the verifier role of the contract. */
  verifierAccount(): Promise<string>;
}
