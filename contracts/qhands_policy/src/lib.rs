#![no_std]
//! # qhands_policy
//!
//! On-chain policy for Hands (AI agents hire verified humans). **This contract
//! never holds CCD or tokens**: no entrypoint is `payable`, so any call or init
//! that attaches CCD is rejected by the host. Wages sit in a native
//! multi-key escrow account (4 keys, threshold 3). The verifier service
//! co-signs a release or refund of that account only after the matching
//! `attest_release` / `attest_refund` transaction here has succeeded; the
//! PLT transfer memo then carries that attest tx hash.
//!
//! What the contract decides, at decision time:
//! * `post_task`: queries the CIS-8004 registry (`agentOf`). The agent token
//!   must exist, be Active, and the sender must be its owner or its
//!   registered `agent_wallet`.
//! * `accept`: the worker needs a V1 record from the verifier that has not
//!   expired, with a matching country of residence; no self-dealing.
//! * `attest_release`: re-checks the worker record AND the agent token
//!   (registry call) at payment time.
//!
//! ## Admin powers (deliberately tiny)
//! `admin` can only (a) `set_paused` (stops NEW `post_task` calls; existing
//! tasks keep running) and (b) `set_verifier`. There is no entrypoint that
//! lets the admin change, cancel, release, refund or delete any task, and the
//! admin is never the verifier (enforced at init and in `set_verifier`).
//!
//! ## Reject codes
//! `Error` variants map to `-1, -2, ...` in declaration order (see the
//! `Error` enum; the same list is in README.md and EVIDENCE.md). The schema
//! embedded in the module lets tools print the variant name.

use concordium_std::*;

/// 24 h grace after the deadline before a no-proof refund may be attested.
const REFUND_GRACE_MS: u64 = 24 * 60 * 60 * 1000;
const COUNTRY_ANY: [u8; 2] = *b"00";

#[derive(Debug, PartialEq, Eq, Reject, Serial, SchemaType)]
pub enum Error {
    /// -1
    #[from(ParseError)]
    ParseError,
    /// -2: caller is not the admin.
    NotAdmin,
    /// -3: caller is not the verifier.
    NotVerifier,
    /// -4: caller is not the task's worker.
    NotWorker,
    /// -5: sender is a contract, an account is required.
    SenderNotAccount,
    /// -6: admin and verifier must differ.
    SameRole,
    /// -7: `post_task` while paused.
    Paused,
    /// -8: malformed parameter value (zero wage, zero token, bad expiry...).
    InvalidParam,
    /// -9: registry has no such agent token.
    AgentNotFound,
    /// -10: registry says the agent token is not Active.
    AgentNotActive,
    /// -11: sender is neither the token owner nor its agent wallet.
    NotAgentController,
    /// -12: registry call failed or returned an unexpected shape (fail closed).
    RegistryCallFailed,
    /// -13: no worker record for this account.
    WorkerNotVerified,
    /// -14: the worker record has expired.
    WorkerExpired,
    /// -15: worker residence does not match the task country.
    WrongResidence,
    /// -16: worker is the agent account (or the escrow) of the task.
    SelfDealing,
    /// -17: the deadline has passed.
    PastDeadline,
    /// -18: the task is in the wrong status for this call.
    BadStatus,
    /// -19: unknown task id.
    TaskNotFound,
    /// -20: unknown worker.
    WorkerNotFound,
    /// -21: refund conditions not met (no timeout, no dispute for the agent).
    RefundNotDue,
    /// -22: this worker already committed.
    AlreadyCommitted,
    /// -23: both blind slots are taken.
    BlindFull,
    /// -24: reveal before both commits exist.
    RevealTooEarly,
    /// -25: sender has no commit on this task.
    NoCommit,
    /// -26: reveal does not hash to the commit.
    BadReveal,
    /// -27: this worker already revealed.
    AlreadyRevealed,
    /// -28: the worker agent token is the posting agent's own token.
    SelfDealingToken,
    /// -29: the worker agent is controlled by the same owner account or wallet as the posting agent
    /// (or by the task's agent account or escrow).
    SelfDealingOwner,
}

pub type ContractResult<A> = Result<A, Error>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serial, Deserial, SchemaType)]
pub enum Status {
    Posted,
    Accepted,
    ProofSubmitted,
    Released,
    Refunded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serial, Deserial, SchemaType)]
pub struct WorkerRecord {
    /// Anchor tx hash of the V&A V1 audit record (VAA) behind this record.
    pub vaa_tx: [u8; 32],
    pub expires: Timestamp,
    /// ISO 3166 alpha-2 country of residence as ASCII, or `00` if unknown.
    pub residence: [u8; 2],
}

/// Two-worker blind commit-reveal state of a task.
#[derive(Debug, Clone, PartialEq, Eq, Serial, Deserial, SchemaType, Default)]
pub struct BlindCheck {
    pub worker_a: Option<AccountAddress>,
    pub commit_a: [u8; 32],
    pub worker_b: Option<AccountAddress>,
    pub commit_b: [u8; 32],
    pub reveal_a: Option<[u8; 32]>,
    pub reveal_b: Option<[u8; 32]>,
    /// Set once both reveals are in: true = answers equal.
    pub matched: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serial, Deserial, SchemaType)]
pub struct Task {
    /// CIS-8004 agent token id (the registry's TokenIdU64: 0x08 + u64 LE).
    pub agent_token: u64,
    pub agent_account: AccountAddress,
    /// Native escrow account that holds the wage (never this contract).
    pub escrow: AccountAddress,
    /// Wage in micro EUDemo (informational, the contract moves nothing).
    pub wage: u64,
    pub deadline: Timestamp,
    /// ISO country the worker must reside in, `00` = anywhere.
    pub country: [u8; 2],
    pub worker: Option<AccountAddress>,
    pub status: Status,
    pub proof_hash: Option<[u8; 32]>,
    pub blind: Option<BlindCheck>,
    /// Set when the task was taken by a verified AGENT through `accept_as_agent`: its CIS-8004 token.
    pub worker_token: Option<u64>,
}

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
pub struct State<S: HasStateApi = StateApi> {
    registry: ContractAddress,
    admin: AccountAddress,
    verifier: AccountAddress,
    paused: bool,
    next_task_id: u64,
    workers: StateMap<AccountAddress, WorkerRecord, S>,
    tasks: StateMap<u64, Task, S>,
}

#[derive(Serial, Deserial, SchemaType)]
pub struct InitParam {
    pub registry: ContractAddress,
    pub admin: AccountAddress,
    pub verifier: AccountAddress,
}

#[derive(Serial, Deserial, SchemaType)]
pub struct RecordWorkerParam {
    pub worker: AccountAddress,
    pub vaa_tx: [u8; 32],
    pub expires: Timestamp,
    pub residence: [u8; 2],
}

#[derive(Serial, Deserial, SchemaType)]
pub struct PostTaskParam {
    pub agent_token: u64,
    pub escrow: AccountAddress,
    pub wage: u64,
    pub deadline: Timestamp,
    pub country: [u8; 2],
}

#[derive(Serial, Deserial, SchemaType)]
pub struct AcceptAsAgentParam {
    pub task_id: u64,
    /// CIS-8004 token of the worker agent. The sender must be its owner or its registered agent wallet.
    pub worker_token: u64,
}

#[derive(Serial, Deserial, SchemaType)]
pub struct SubmitProofParam {
    pub task_id: u64,
    pub proof_hash: [u8; 32],
}

#[derive(Serial, Deserial, SchemaType)]
pub struct AttestRefundParam {
    pub task_id: u64,
    /// true = a dispute was resolved for the agent (verifier decision).
    pub dispute_for_agent: bool,
}

#[derive(Serial, Deserial, SchemaType)]
pub struct BlindCommitParam {
    pub task_id: u64,
    /// sha256(answer_hash || salt)
    pub commit: [u8; 32],
}

#[derive(Serial, Deserial, SchemaType)]
pub struct BlindRevealParam {
    pub task_id: u64,
    pub answer_hash: [u8; 32],
    pub salt: [u8; 32],
}

#[derive(Serial, Deserial, SchemaType)]
pub struct ConfigView {
    pub registry: ContractAddress,
    pub admin: AccountAddress,
    pub verifier: AccountAddress,
    pub paused: bool,
    pub next_task_id: u64,
}

#[derive(Debug, PartialEq, Serial, Deserial, SchemaType)]
pub enum Event {
    Paused { paused: bool },
    VerifierSet { verifier: AccountAddress },
    WorkerRecorded { worker: AccountAddress, vaa_tx: [u8; 32], expires: Timestamp, residence: [u8; 2] },
    TaskPosted {
        task_id: u64,
        agent_token: u64,
        agent_account: AccountAddress,
        escrow: AccountAddress,
        wage: u64,
        deadline: Timestamp,
        country: [u8; 2],
    },
    TaskAccepted { task_id: u64, worker: AccountAddress },
    /// A verified agent (CIS-8004 token, Active) took the task. Appended after the human events so earlier tags stay stable.
    TaskAcceptedByAgent { task_id: u64, worker: AccountAddress, worker_token: u64, poster_token: u64 },
    ProofSubmitted { task_id: u64, worker: AccountAddress, proof_hash: [u8; 32] },
    Released { task_id: u64, worker: AccountAddress },
    Refunded { task_id: u64, dispute_for_agent: bool },
    BlindCommitted { task_id: u64, worker: AccountAddress },
    BlindRevealed { task_id: u64, worker: AccountAddress },
    BlindResolved { task_id: u64, matched: bool },
}

// ---------------------------------------------------------------- helpers

fn sender_account(ctx: &ReceiveContext) -> ContractResult<AccountAddress> {
    match ctx.sender() {
        Address::Account(a) => Ok(a),
        Address::Contract(_) => Err(Error::SenderNotAccount),
    }
}

fn now_ms(ctx: &ReceiveContext) -> u64 {
    ctx.metadata().slot_time().timestamp_millis()
}

fn load_task<S: HasStateApi>(state: &State<S>, id: u64) -> ContractResult<Task> {
    state.tasks.get(&id).map(|t| t.clone()).ok_or(Error::TaskNotFound)
}

/// Worker must have an unexpired record whose residence fits `country`.
fn check_worker<S: HasStateApi>(
    state: &State<S>,
    worker: &AccountAddress,
    country: [u8; 2],
    now: u64,
) -> ContractResult<()> {
    let rec = state.workers.get(worker).ok_or(Error::WorkerNotVerified)?;
    ensure!(rec.expires.timestamp_millis() > now, Error::WorkerExpired);
    ensure!(country == COUNTRY_ANY || rec.residence == country, Error::WrongResidence);
    Ok(())
}

/// Minimal reader over the `agentOf` return bytes. Layout (proven live
/// against `<12802,0>`): flag, token (0x08 + u64 LE), owner (32 B),
/// agent_uri Option<String>, metadata_hash Option<[u8;32]>,
/// external_reference Option<ExtRef>, agent_wallet Option<AccountAddress>,
/// status u8 (0 Active, 1 Revoked).
struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> ContractResult<&'a [u8]> {
        let end = self.pos.checked_add(n).ok_or(Error::RegistryCallFailed)?;
        let s = self.bytes.get(self.pos..end).ok_or(Error::RegistryCallFailed)?;
        self.pos = end;
        Ok(s)
    }
    fn u8(&mut self) -> ContractResult<u8> {
        Ok(self.take(1)?[0])
    }
    fn u32_le(&mut self) -> ContractResult<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn skip_string(&mut self) -> ContractResult<()> {
        let n = self.u32_le()? as usize;
        self.take(n)?;
        Ok(())
    }
    fn account(&mut self) -> ContractResult<AccountAddress> {
        let mut a = [0u8; 32];
        a.copy_from_slice(self.take(32)?);
        Ok(AccountAddress(a))
    }
}

struct AgentInfo {
    owner: AccountAddress,
    wallet: Option<AccountAddress>,
    active: bool,
}

fn parse_agent_view(bytes: &[u8]) -> ContractResult<AgentInfo> {
    let mut r = Reader { bytes, pos: 0 };
    if r.u8()? == 0 {
        return Err(Error::AgentNotFound);
    }
    r.take(9)?; // token id
    let owner = r.account()?;
    if r.u8()? == 1 {
        r.skip_string()?; // agent_uri
    }
    if r.u8()? == 1 {
        r.take(32)?; // metadata_hash
    }
    if r.u8()? == 1 {
        r.take(16)?; // ext ref registry contract address
        if r.u8()? != 0 {
            return Err(Error::RegistryCallFailed);
        }
        r.skip_string()?; // namespace
        r.skip_string()?; // key_type
        let n = r.u32_le()? as usize; // public_key
        r.take(n)?;
    }
    let wallet = if r.u8()? == 1 { Some(r.account()?) } else { None };
    let status = r.u8()?;
    Ok(AgentInfo { owner, wallet, active: status == 0 })
}

/// Cross-contract read of `CIS-8004.agentOf`. Any failure fails closed.
fn query_agent(host: &Host<State>, token: u64) -> ContractResult<AgentInfo> {
    let mut param = [0u8; 9];
    param[0] = 8;
    param[1..9].copy_from_slice(&token.to_le_bytes());
    let registry = host.state().registry;
    let resp = host
        .invoke_contract_raw_read_only(
            &registry,
            Parameter::new_unchecked(&param),
            EntrypointName::new_unchecked("agentOf"),
            Amount::zero(),
        )
        .map_err(|_| Error::RegistryCallFailed)?;
    let mut resp = resp.ok_or(Error::RegistryCallFailed)?;
    let size = resp.size() as usize;
    let mut bytes = vec![0u8; size];
    let n = resp.read(&mut bytes).map_err(|_| Error::RegistryCallFailed)?;
    ensure!(n == size, Error::RegistryCallFailed);
    parse_agent_view(&bytes)
}

// ------------------------------------------------------------------- init

#[init(contract = "qhands_policy", parameter = "InitParam", error = "Error")]
fn contract_init(ctx: &InitContext, state_builder: &mut StateBuilder) -> InitResult<State> {
    let p: InitParam = ctx.parameter_cursor().get()?;
    if p.admin == p.verifier {
        return Err(Reject::from(Error::SameRole));
    }
    Ok(State {
        registry: p.registry,
        admin: p.admin,
        verifier: p.verifier,
        paused: false,
        next_task_id: 1,
        workers: state_builder.new_map(),
        tasks: state_builder.new_map(),
    })
}

// ------------------------------------------------------------ admin calls

#[receive(
    contract = "qhands_policy",
    name = "set_paused",
    parameter = "bool",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_set_paused(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    ensure!(sender_account(ctx)? == host.state().admin, Error::NotAdmin);
    let paused: bool = ctx.parameter_cursor().get()?;
    host.state_mut().paused = paused;
    logger.log(&Event::Paused { paused }).map_err(|_| Error::InvalidParam)?;
    Ok(())
}

#[receive(
    contract = "qhands_policy",
    name = "set_verifier",
    parameter = "AccountAddress",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_set_verifier(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    ensure!(sender_account(ctx)? == host.state().admin, Error::NotAdmin);
    let v: AccountAddress = ctx.parameter_cursor().get()?;
    ensure!(v != host.state().admin, Error::SameRole);
    host.state_mut().verifier = v;
    logger.log(&Event::VerifierSet { verifier: v }).map_err(|_| Error::InvalidParam)?;
    Ok(())
}

// --------------------------------------------------------- verifier calls

#[receive(
    contract = "qhands_policy",
    name = "record_worker",
    parameter = "RecordWorkerParam",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_record_worker(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    ensure!(sender_account(ctx)? == host.state().verifier, Error::NotVerifier);
    let p: RecordWorkerParam = ctx.parameter_cursor().get()?;
    ensure!(p.expires.timestamp_millis() > now_ms(ctx), Error::InvalidParam);
    ensure!(p.vaa_tx != [0u8; 32], Error::InvalidParam);
    let _ = host.state_mut().workers.insert(
        p.worker,
        WorkerRecord { vaa_tx: p.vaa_tx, expires: p.expires, residence: p.residence },
    );
    logger
        .log(&Event::WorkerRecorded {
            worker: p.worker,
            vaa_tx: p.vaa_tx,
            expires: p.expires,
            residence: p.residence,
        })
        .map_err(|_| Error::InvalidParam)?;
    Ok(())
}

// ------------------------------------------------------------- agent call

#[receive(
    contract = "qhands_policy",
    name = "post_task",
    parameter = "PostTaskParam",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_post_task(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let sender = sender_account(ctx)?;
    ensure!(!host.state().paused, Error::Paused);
    let p: PostTaskParam = ctx.parameter_cursor().get()?;
    ensure!(p.wage > 0 && p.agent_token > 0, Error::InvalidParam);
    ensure!(p.escrow != sender, Error::InvalidParam);
    ensure!(p.deadline.timestamp_millis() > now_ms(ctx), Error::PastDeadline);
    // Registry read at decision time.
    let agent = query_agent(host, p.agent_token)?;
    ensure!(agent.active, Error::AgentNotActive);
    ensure!(
        sender == agent.owner || agent.wallet == Some(sender),
        Error::NotAgentController
    );
    let state = host.state_mut();
    let task_id = state.next_task_id;
    state.next_task_id = task_id + 1;
    let _ = state.tasks.insert(
        task_id,
        Task {
            agent_token: p.agent_token,
            agent_account: sender,
            escrow: p.escrow,
            wage: p.wage,
            deadline: p.deadline,
            country: p.country,
            worker: None,
            status: Status::Posted,
            proof_hash: None,
            blind: None,
            worker_token: None,
        },
    );
    logger
        .log(&Event::TaskPosted {
            task_id,
            agent_token: p.agent_token,
            agent_account: sender,
            escrow: p.escrow,
            wage: p.wage,
            deadline: p.deadline,
            country: p.country,
        })
        .map_err(|_| Error::InvalidParam)?;
    Ok(())
}

// ----------------------------------------------------------- worker calls

#[receive(
    contract = "qhands_policy",
    name = "accept",
    parameter = "u64",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_accept(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let worker = sender_account(ctx)?;
    let id: u64 = ctx.parameter_cursor().get()?;
    let now = now_ms(ctx);
    let task = load_task(host.state(), id)?;
    check_worker(host.state(), &worker, task.country, now)?;
    ensure!(worker != task.agent_account && worker != task.escrow, Error::SelfDealing);
    ensure!(task.status == Status::Posted, Error::BadStatus);
    ensure!(now <= task.deadline.timestamp_millis(), Error::PastDeadline);
    let mut t = host.state_mut().tasks.get_mut(&id).ok_or(Error::TaskNotFound)?;
    t.worker = Some(worker);
    t.status = Status::Accepted;
    drop(t);
    logger.log(&Event::TaskAccepted { task_id: id, worker }).map_err(|_| Error::InvalidParam)?;
    Ok(())
}

/// A2A: a verified agent takes a task posted by another verified agent. Reads the registry twice at decision
/// time: the worker token (Active; sender is its owner or agent wallet) and the posting token (so that the
/// worker cannot be the same token, nor controlled by the same owner or wallet: no self-dealing by token or by owner).
#[receive(
    contract = "qhands_policy",
    name = "accept_as_agent",
    parameter = "AcceptAsAgentParam",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_accept_as_agent(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let sender = sender_account(ctx)?;
    let p: AcceptAsAgentParam = ctx.parameter_cursor().get()?;
    ensure!(p.worker_token > 0, Error::InvalidParam);
    let now = now_ms(ctx);
    let task = load_task(host.state(), p.task_id)?;
    ensure!(p.worker_token != task.agent_token, Error::SelfDealingToken);
    ensure!(task.status == Status::Posted, Error::BadStatus);
    ensure!(now <= task.deadline.timestamp_millis(), Error::PastDeadline);
    // the worker agent: must exist, be Active, and the sender must control it
    let worker = query_agent(host, p.worker_token)?;
    ensure!(worker.active, Error::AgentNotActive);
    ensure!(sender == worker.owner || worker.wallet == Some(sender), Error::NotAgentController);
    // the posting agent, read now (ownership may have moved since post_task)
    let poster = query_agent(host, task.agent_token)?;
    let poster_side = |a: &AccountAddress| {
        *a == poster.owner || poster.wallet == Some(*a) || *a == task.agent_account || *a == task.escrow
    };
    ensure!(
        !poster_side(&sender) && !poster_side(&worker.owner) && !worker.wallet.map_or(false, |w| poster_side(&w)),
        Error::SelfDealingOwner
    );
    let mut t = host.state_mut().tasks.get_mut(&p.task_id).ok_or(Error::TaskNotFound)?;
    t.worker = Some(sender);
    t.worker_token = Some(p.worker_token);
    t.status = Status::Accepted;
    drop(t);
    logger
        .log(&Event::TaskAcceptedByAgent { task_id: p.task_id, worker: sender, worker_token: p.worker_token, poster_token: task.agent_token })
        .map_err(|_| Error::InvalidParam)?;
    Ok(())
}

#[receive(
    contract = "qhands_policy",
    name = "submit_proof",
    parameter = "SubmitProofParam",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_submit_proof(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let sender = sender_account(ctx)?;
    let p: SubmitProofParam = ctx.parameter_cursor().get()?;
    let task = load_task(host.state(), p.task_id)?;
    ensure!(task.worker == Some(sender), Error::NotWorker);
    ensure!(task.status == Status::Accepted, Error::BadStatus);
    ensure!(now_ms(ctx) <= task.deadline.timestamp_millis(), Error::PastDeadline);
    ensure!(p.proof_hash != [0u8; 32], Error::InvalidParam);
    let mut t = host.state_mut().tasks.get_mut(&p.task_id).ok_or(Error::TaskNotFound)?;
    t.status = Status::ProofSubmitted;
    t.proof_hash = Some(p.proof_hash);
    drop(t);
    logger
        .log(&Event::ProofSubmitted { task_id: p.task_id, worker: sender, proof_hash: p.proof_hash })
        .map_err(|_| Error::InvalidParam)?;
    Ok(())
}

// -------------------------------------------------------- attest (verifier)

#[receive(
    contract = "qhands_policy",
    name = "attest_release",
    parameter = "u64",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_attest_release(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    ensure!(sender_account(ctx)? == host.state().verifier, Error::NotVerifier);
    let id: u64 = ctx.parameter_cursor().get()?;
    let task = load_task(host.state(), id)?;
    ensure!(task.status == Status::ProofSubmitted, Error::BadStatus);
    let worker = task.worker.ok_or(Error::BadStatus)?;
    // Re-check at payment time: the worker (a human record (G4), or for an agent worker its Active CIS-8004 token) and the agent token (G1).
    match task.worker_token {
        None => check_worker(host.state(), &worker, task.country, now_ms(ctx))?,
        Some(tok) => {
            let w = query_agent(host, tok)?;
            ensure!(w.active, Error::AgentNotActive);
        }
    }
    let agent = query_agent(host, task.agent_token)?;
    ensure!(agent.active, Error::AgentNotActive);
    let mut t = host.state_mut().tasks.get_mut(&id).ok_or(Error::TaskNotFound)?;
    t.status = Status::Released;
    drop(t);
    logger.log(&Event::Released { task_id: id, worker }).map_err(|_| Error::InvalidParam)?;
    Ok(())
}

#[receive(
    contract = "qhands_policy",
    name = "attest_refund",
    parameter = "AttestRefundParam",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_attest_refund(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    ensure!(sender_account(ctx)? == host.state().verifier, Error::NotVerifier);
    let p: AttestRefundParam = ctx.parameter_cursor().get()?;
    let task = load_task(host.state(), p.task_id)?;
    ensure!(
        matches!(task.status, Status::Posted | Status::Accepted | Status::ProofSubmitted),
        Error::BadStatus
    );
    if p.dispute_for_agent {
        // A dispute only exists once a worker has taken the task.
        ensure!(
            matches!(task.status, Status::Accepted | Status::ProofSubmitted),
            Error::RefundNotDue
        );
    } else {
        let due = task.deadline.timestamp_millis().saturating_add(REFUND_GRACE_MS);
        ensure!(now_ms(ctx) > due && task.proof_hash.is_none(), Error::RefundNotDue);
    }
    let mut t = host.state_mut().tasks.get_mut(&p.task_id).ok_or(Error::TaskNotFound)?;
    t.status = Status::Refunded;
    drop(t);
    logger
        .log(&Event::Refunded { task_id: p.task_id, dispute_for_agent: p.dispute_for_agent })
        .map_err(|_| Error::InvalidParam)?;
    Ok(())
}

// ------------------------------------------------------------- blind check

#[receive(
    contract = "qhands_policy",
    name = "blind_commit",
    parameter = "BlindCommitParam",
    error = "Error",
    mutable,
    enable_logger
)]
fn contract_blind_commit(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<()> {
    let worker = sender_account(ctx)?;
    let p: BlindCommitParam = ctx.parameter_cursor().get()?;
    let now = now_ms(ctx);
    let task = load_task(host.state(), p.task_id)?;
    check_worker(host.state(), &worker, task.country, now)?;
    ensure!(worker != task.agent_account && worker != task.escrow, Error::SelfDealing);
    ensure!(
        matches!(task.status, Status::Posted | Status::Accepted | Status::ProofSubmitted),
        Error::BadStatus
    );
    ensure!(now <= task.deadline.timestamp_millis(), Error::PastDeadline);
    let mut b = task.blind.unwrap_or_default();
    ensure!(b.worker_a != Some(worker) && b.worker_b != Some(worker), Error::AlreadyCommitted);
    if b.worker_a.is_none() {
        b.worker_a = Some(worker);
        b.commit_a = p.commit;
    } else if b.worker_b.is_none() {
        b.worker_b = Some(worker);
        b.commit_b = p.commit;
    } else {
        return Err(Error::BlindFull);
    }
    let mut t = host.state_mut().tasks.get_mut(&p.task_id).ok_or(Error::TaskNotFound)?;
    t.blind = Some(b);
    drop(t);
    logger
        .log(&Event::BlindCommitted { task_id: p.task_id, worker })
        .map_err(|_| Error::InvalidParam)?;
    Ok(())
}

#[receive(
    contract = "qhands_policy",
    name = "blind_reveal",
    parameter = "BlindRevealParam",
    error = "Error",
    mutable,
    enable_logger,
    crypto_primitives
)]
fn contract_blind_reveal(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
    crypto: &CryptoPrimitives,
) -> ContractResult<()> {
    let worker = sender_account(ctx)?;
    let p: BlindRevealParam = ctx.parameter_cursor().get()?;
    let task = load_task(host.state(), p.task_id)?;
    let mut b = task.blind.ok_or(Error::NoCommit)?;
    ensure!(b.worker_a.is_some() && b.worker_b.is_some(), Error::RevealTooEarly);
    let is_a = if b.worker_a == Some(worker) {
        true
    } else if b.worker_b == Some(worker) {
        false
    } else {
        return Err(Error::NoCommit);
    };
    ensure!(
        if is_a { b.reveal_a.is_none() } else { b.reveal_b.is_none() },
        Error::AlreadyRevealed
    );
    let mut buf = [0u8; 64];
    buf[..32].copy_from_slice(&p.answer_hash);
    buf[32..].copy_from_slice(&p.salt);
    let h = crypto.hash_sha2_256(&buf).0;
    let expected = if is_a { b.commit_a } else { b.commit_b };
    ensure!(h == expected, Error::BadReveal);
    if is_a {
        b.reveal_a = Some(p.answer_hash);
    } else {
        b.reveal_b = Some(p.answer_hash);
    }
    let resolved = match (b.reveal_a, b.reveal_b) {
        (Some(x), Some(y)) => {
            b.matched = Some(x == y);
            Some(x == y)
        }
        _ => None,
    };
    let mut t = host.state_mut().tasks.get_mut(&p.task_id).ok_or(Error::TaskNotFound)?;
    t.blind = Some(b);
    drop(t);
    logger
        .log(&Event::BlindRevealed { task_id: p.task_id, worker })
        .map_err(|_| Error::InvalidParam)?;
    if let Some(matched) = resolved {
        logger
            .log(&Event::BlindResolved { task_id: p.task_id, matched })
            .map_err(|_| Error::InvalidParam)?;
    }
    Ok(())
}

// ------------------------------------------------------------------ views

#[receive(
    contract = "qhands_policy",
    name = "view_task",
    parameter = "u64",
    return_value = "Task",
    error = "Error"
)]
fn contract_view_task(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Task> {
    let id: u64 = ctx.parameter_cursor().get()?;
    load_task(host.state(), id)
}

#[receive(
    contract = "qhands_policy",
    name = "view_worker",
    parameter = "AccountAddress",
    return_value = "WorkerRecord",
    error = "Error"
)]
fn contract_view_worker(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<WorkerRecord> {
    let a: AccountAddress = ctx.parameter_cursor().get()?;
    host.state().workers.get(&a).map(|w| w.clone()).ok_or(Error::WorkerNotFound)
}

#[receive(
    contract = "qhands_policy",
    name = "view_config",
    return_value = "ConfigView",
    error = "Error"
)]
fn contract_view_config(_ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<ConfigView> {
    let s = host.state();
    Ok(ConfigView {
        registry: s.registry,
        admin: s.admin,
        verifier: s.verifier,
        paused: s.paused,
        next_task_id: s.next_task_id,
    })
}
