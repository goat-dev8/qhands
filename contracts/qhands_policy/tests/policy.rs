//! qhands_policy integration tests (concordium-smart-contract-testing).
//! Deploys a mock CIS-8004 registry (same `agentOf` byte layout as the real
//! `<12802,0>`) and the policy contract, then drives every success path and
//! every named error code.

use concordium_smart_contract_testing::*;
use concordium_contracts_common::{Deserial, Serial};
use concordium_std::Reject;
use qhands_policy::*;

const T0: u64 = 1_700_000_000_000;
const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;

// Frozen reject codes (declaration order of `Error`).
const NOT_ADMIN: i32 = -2;
const NOT_VERIFIER: i32 = -3;
const NOT_WORKER: i32 = -4;
const SENDER_NOT_ACCOUNT: i32 = -5;
const SAME_ROLE: i32 = -6;
const PAUSED: i32 = -7;
const INVALID_PARAM: i32 = -8;
const AGENT_NOT_FOUND: i32 = -9;
const AGENT_NOT_ACTIVE: i32 = -10;
const NOT_AGENT_CONTROLLER: i32 = -11;
const REGISTRY_CALL_FAILED: i32 = -12;
const WORKER_NOT_VERIFIED: i32 = -13;
const WORKER_EXPIRED: i32 = -14;
const WRONG_RESIDENCE: i32 = -15;
const SELF_DEALING: i32 = -16;
const PAST_DEADLINE: i32 = -17;
const BAD_STATUS: i32 = -18;
const TASK_NOT_FOUND: i32 = -19;
const WORKER_NOT_FOUND: i32 = -20;
const REFUND_NOT_DUE: i32 = -21;
const ALREADY_COMMITTED: i32 = -22;
const BLIND_FULL: i32 = -23;
const REVEAL_TOO_EARLY: i32 = -24;
const NO_COMMIT: i32 = -25;
const BAD_REVEAL: i32 = -26;
const ALREADY_REVEALED: i32 = -27;
const SELF_DEALING_TOKEN: i32 = -28;
const SELF_DEALING_OWNER: i32 = -29;

const TOKEN_OK: u64 = 7001; // owner = agent_owner, wallet = agent_wallet, Active
const TOKEN_REVOKED: u64 = 1500;
const TOKEN_OTHER: u64 = 1600; // owned by someone else, no wallet
const TOKEN_UNKNOWN: u64 = 9999;
const TOKEN_WORKER_AGENT: u64 = 7002; // owner = worker_owner, wallet = worker_wallet, Active
const TOKEN_SAME_OWNER: u64 = 7003; // a second token of the SAME owner as TOKEN_OK
const TOKEN_WORKER_WALLET_IS_POSTER: u64 = 7004; // other owner, but its agent wallet is the poster's owner

fn acc(b: u8) -> AccountAddress {
    AccountAddress([b; 32])
}
fn admin() -> AccountAddress { acc(1) }
fn verifier() -> AccountAddress { acc(2) }
fn agent_owner() -> AccountAddress { acc(3) }
fn agent_wallet() -> AccountAddress { acc(4) }
fn w1() -> AccountAddress { acc(5) }
fn w2() -> AccountAddress { acc(6) }
fn w3() -> AccountAddress { acc(7) }
fn escrow() -> AccountAddress { acc(8) }
fn stranger() -> AccountAddress { acc(9) }
fn other_owner() -> AccountAddress { acc(10) }
fn deployer() -> AccountAddress { acc(11) }
fn worker_owner() -> AccountAddress { acc(12) }
fn worker_wallet() -> AccountAddress { acc(13) }

fn energy() -> Energy { Energy::from(300_000) }
fn ts(ms: u64) -> Timestamp { Timestamp::from_timestamp_millis(ms) }

struct Env {
    chain: Chain,
    registry: ContractAddress,
    policy: ContractAddress,
    now: u64,
}

fn assert_reject<T: std::fmt::Debug>(r: Result<T, ContractInvokeError>, code: i32) {
    match r {
        Ok(v) => panic!("expected reject {code}, got success: {v:?}"),
        Err(e) => assert_eq!(e.reject_code(), Some(code), "expected {code}, got {:?} ({e:?})", e.reject_code()),
    }
}
fn ok<T: std::fmt::Debug>(r: Result<T, ContractInvokeError>) -> T {
    match r {
        Ok(v) => v,
        Err(e) => panic!("expected success, got {:?} ({e:?})", e.reject_code()),
    }
}

/// sha256(a || b) for two 32-byte inputs. Independent of the contract's
/// host hasher, so a passing reveal proves the two agree.
fn sha(a: [u8; 32], b: [u8; 32]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut msg = [0u8; 128];
    msg[..32].copy_from_slice(&a);
    msg[32..64].copy_from_slice(&b);
    msg[64] = 0x80;
    msg[120..].copy_from_slice(&512u64.to_be_bytes());
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    for block in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[4 * i], block[4 * i + 1], block[4 * i + 2], block[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(maj);
            v[7] = v[6];
            v[6] = v[5];
            v[5] = v[4];
            v[4] = v[3].wrapping_add(t1);
            v[3] = v[2];
            v[2] = v[1];
            v[1] = v[0];
            v[0] = t1.wrapping_add(t2);
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    let mut out = [0u8; 32];
    for i in 0..8 {
        out[4 * i..4 * i + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
}

impl Env {
    fn new() -> Self {
        let mut chain = Chain::new_with_time(SlotTime::from_timestamp_millis(T0));
        for a in [admin(), verifier(), agent_owner(), agent_wallet(), w1(), w2(), w3(), escrow(), stranger(), other_owner(), deployer(), worker_owner(), worker_wallet()] {
            chain.create_account(Account::new(a, Amount::from_ccd(100_000)));
        }
        let manifest = std::env::var("CARGO_MANIFEST_DIR").unwrap();
        let mock = module_load_v1(format!("{manifest}/mock_registry/hands_mock_registry.wasm.v1")).unwrap();
        let md = chain.module_deploy_v1(Signer::with_one_key(), deployer(), mock).unwrap();
        let mi = chain
            .contract_init(Signer::with_one_key(), deployer(), energy(), InitContractPayload {
                mod_ref: md.module_reference,
                init_name: OwnedContractName::new_unchecked("init_hands_mock_registry".into()),
                param: OwnedParameter::empty(),
                amount: Amount::zero(),
            })
            .unwrap();
        let registry = mi.contract_address;
        for (token, owner, wallet, status) in [
            (TOKEN_OK, agent_owner(), Some(agent_wallet()), 0u8),
            (TOKEN_REVOKED, agent_owner(), None, 1u8),
            (TOKEN_OTHER, other_owner(), None, 0u8),
            (TOKEN_WORKER_AGENT, worker_owner(), Some(worker_wallet()), 0u8),
            (TOKEN_SAME_OWNER, agent_owner(), None, 0u8),
            (TOKEN_WORKER_WALLET_IS_POSTER, worker_owner(), Some(agent_owner()), 0u8),
        ] {
            chain
                .contract_update(Signer::with_one_key(), deployer(), Address::Account(deployer()), energy(), UpdateContractPayload {
                    address: registry,
                    receive_name: OwnedReceiveName::new_unchecked("hands_mock_registry.set_agent".into()),
                    message: OwnedParameter::from_serial(&(token, owner, wallet, status)).unwrap(),
                    amount: Amount::zero(),
                })
                .unwrap();
        }
        let module = module_load_output().unwrap();
        let pd = chain.module_deploy_v1(Signer::with_one_key(), deployer(), module).unwrap();
        let pi = chain
            .contract_init(Signer::with_one_key(), deployer(), energy(), InitContractPayload {
                mod_ref: pd.module_reference,
                init_name: OwnedContractName::new_unchecked("init_qhands_policy".into()),
                param: OwnedParameter::from_serial(&InitParam { registry, admin: admin(), verifier: verifier() }).unwrap(),
                amount: Amount::zero(),
            })
            .unwrap();
        Env { chain, registry, policy: pi.contract_address, now: T0 }
    }

    fn call_raw(&mut self, who: AccountAddress, name: &str, bytes: Vec<u8>, amount: Amount) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.chain.contract_update(Signer::with_one_key(), who, Address::Account(who), energy(), UpdateContractPayload {
            address: self.policy,
            receive_name: OwnedReceiveName::new_unchecked(format!("qhands_policy.{name}")),
            message: OwnedParameter::try_from(bytes).unwrap(),
            amount,
        })
    }
    fn call<P: Serial>(&mut self, who: AccountAddress, name: &str, p: &P) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.call_raw(who, name, to_bytes(p), Amount::zero())
    }
    fn view<T: Deserial, P: Serial>(&self, name: &str, p: &P) -> Result<T, ContractInvokeError> {
        let r = self.chain.contract_invoke(deployer(), Address::Account(deployer()), energy(), UpdateContractPayload {
            address: self.policy,
            receive_name: OwnedReceiveName::new_unchecked(format!("qhands_policy.{name}")),
            message: OwnedParameter::from_serial(p).unwrap(),
            amount: Amount::zero(),
        })?;
        Ok(r.parse_return_value::<T>().unwrap())
    }
    fn task(&self, id: u64) -> Task {
        self.view("view_task", &id).unwrap()
    }
    fn config(&self) -> ConfigView {
        self.view("view_config", &()).unwrap()
    }
    fn tick(&mut self, ms: u64) {
        self.chain.tick_block_time(Duration::from_millis(ms)).unwrap();
        self.now += ms;
    }
    fn registry_call<P: Serial>(&mut self, name: &str, p: &P) {
        self.chain
            .contract_update(Signer::with_one_key(), deployer(), Address::Account(deployer()), energy(), UpdateContractPayload {
                address: self.registry,
                receive_name: OwnedReceiveName::new_unchecked(format!("hands_mock_registry.{name}")),
                message: OwnedParameter::from_serial(p).unwrap(),
                amount: Amount::zero(),
            })
            .unwrap();
    }
    fn set_agent(&mut self, token: u64, owner: AccountAddress, wallet: Option<AccountAddress>, status: u8) {
        self.registry_call("set_agent", &(token, owner, wallet, status));
    }
    fn events(r: &ContractInvokeSuccess) -> Vec<Event> {
        r.events().flat_map(|(_, evs)| evs.iter().map(|e| e.parse::<Event>().unwrap())).collect()
    }
    fn balance(&self) -> u64 {
        self.chain.contract_balance(self.policy).map(|a| a.micro_ccd()).unwrap_or(0)
    }

    fn record(&mut self, w: AccountAddress, expires_in: u64, res: &[u8; 2]) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        let p = RecordWorkerParam { worker: w, vaa_tx: [7u8; 32], expires: ts(self.now + expires_in), residence: *res };
        self.call(verifier(), "record_worker", &p)
    }
    fn post_by(&mut self, who: AccountAddress, token: u64, deadline_in: u64, country: &[u8; 2]) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        let p = PostTaskParam { agent_token: token, escrow: escrow(), wage: 1_500_000, deadline: ts(self.now + deadline_in), country: *country };
        self.call(who, "post_task", &p)
    }
    /// Post as the token owner, country anywhere, deadline +2 h. Returns the id.
    fn post(&mut self) -> u64 {
        let id = self.config().next_task_id;
        ok(self.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"00"));
        id
    }
    fn accept(&mut self, w: AccountAddress, id: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.call(w, "accept", &id)
    }
    fn proof(&mut self, w: AccountAddress, id: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.call(w, "submit_proof", &SubmitProofParam { task_id: id, proof_hash: [9u8; 32] })
    }
    fn release(&mut self, id: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.call(verifier(), "attest_release", &id)
    }
    fn refund(&mut self, id: u64, dispute: bool) -> Result<ContractInvokeSuccess, ContractInvokeError> {
        self.call(verifier(), "attest_refund", &AttestRefundParam { task_id: id, dispute_for_agent: dispute })
    }
    /// A task taken by w1 (valid record), proof submitted.
    fn proven_task(&mut self) -> u64 {
        ok(self.record(w1(), 30 * DAY, b"DE"));
        let id = self.post();
        ok(self.accept(w1(), id));
        ok(self.proof(w1(), id));
        id
    }
}

fn fresh_chain_with_module() -> (Chain, ModuleDeploySuccess) {
    let mut chain = Chain::new_with_time(SlotTime::from_timestamp_millis(T0));
    chain.create_account(Account::new(deployer(), Amount::from_ccd(1000)));
    let module = module_load_output().unwrap();
    let pd = chain.module_deploy_v1(Signer::with_one_key(), deployer(), module).unwrap();
    (chain, pd)
}

fn init_payload(pd: &ModuleDeploySuccess, adm: AccountAddress, ver: AccountAddress, amount: Amount) -> InitContractPayload {
    InitContractPayload {
        mod_ref: pd.module_reference,
        init_name: OwnedContractName::new_unchecked("init_qhands_policy".into()),
        param: OwnedParameter::from_serial(&InitParam { registry: ContractAddress::new(12802, 0), admin: adm, verifier: ver }).unwrap(),
        amount,
    }
}

// ============================================================== init / admin

#[test]
fn init_same_admin_and_verifier_rejected() {
    let (mut chain, pd) = fresh_chain_with_module();
    let r = chain.contract_init(Signer::with_one_key(), deployer(), energy(), init_payload(&pd, admin(), admin(), Amount::zero()));
    match r {
        Err(e) => assert!(format!("{e:?}").contains("Reject { reason: -6"), "{e:?}"),
        Ok(_) => panic!("expected SameRole reject"),
    }
}

#[test]
fn init_with_ccd_rejected() {
    let (mut chain, pd) = fresh_chain_with_module();
    let r = chain.contract_init(Signer::with_one_key(), deployer(), energy(), init_payload(&pd, admin(), verifier(), Amount::from_ccd(1)));
    assert!(r.is_err(), "init with CCD must be rejected");
}

#[test]
fn config_view_after_init() {
    let e = Env::new();
    let c = e.config();
    assert_eq!(c.registry, e.registry);
    assert_eq!(c.admin, admin());
    assert_eq!(c.verifier, verifier());
    assert!(!c.paused);
    assert_eq!(c.next_task_id, 1);
}

#[test]
fn reject_codes_match_declaration_order() {
    let pairs: Vec<(Error, i32)> = vec![
        (Error::ParseError, -1), (Error::NotAdmin, NOT_ADMIN), (Error::NotVerifier, NOT_VERIFIER),
        (Error::NotWorker, NOT_WORKER), (Error::SenderNotAccount, SENDER_NOT_ACCOUNT),
        (Error::SameRole, SAME_ROLE), (Error::Paused, PAUSED), (Error::InvalidParam, INVALID_PARAM),
        (Error::AgentNotFound, AGENT_NOT_FOUND), (Error::AgentNotActive, AGENT_NOT_ACTIVE),
        (Error::NotAgentController, NOT_AGENT_CONTROLLER), (Error::RegistryCallFailed, REGISTRY_CALL_FAILED),
        (Error::WorkerNotVerified, WORKER_NOT_VERIFIED), (Error::WorkerExpired, WORKER_EXPIRED),
        (Error::WrongResidence, WRONG_RESIDENCE), (Error::SelfDealing, SELF_DEALING),
        (Error::PastDeadline, PAST_DEADLINE), (Error::BadStatus, BAD_STATUS), (Error::TaskNotFound, TASK_NOT_FOUND),
        (Error::WorkerNotFound, WORKER_NOT_FOUND), (Error::RefundNotDue, REFUND_NOT_DUE),
        (Error::AlreadyCommitted, ALREADY_COMMITTED), (Error::BlindFull, BLIND_FULL),
        (Error::RevealTooEarly, REVEAL_TOO_EARLY), (Error::NoCommit, NO_COMMIT),
        (Error::BadReveal, BAD_REVEAL), (Error::AlreadyRevealed, ALREADY_REVEALED),
        (Error::SelfDealingToken, SELF_DEALING_TOKEN), (Error::SelfDealingOwner, SELF_DEALING_OWNER),
    ];
    for (err, code) in pairs {
        let name = format!("{err:?}");
        let r: Reject = err.into();
        assert_eq!(r.error_code.get(), code, "{name}");
    }
}

#[test]
fn admin_pause_blocks_new_posts_only() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    let id = e.post();
    let r = ok(e.call(admin(), "set_paused", &true));
    assert_eq!(Env::events(&r), vec![Event::Paused { paused: true }]);
    assert_reject(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"00"), PAUSED);
    // an existing task keeps running while paused
    ok(e.accept(w1(), id));
    ok(e.proof(w1(), id));
    ok(e.release(id));
    ok(e.call(admin(), "set_paused", &false));
    ok(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"00"));
}

#[test]
fn only_admin_can_pause_or_set_verifier() {
    let mut e = Env::new();
    assert_reject(e.call(stranger(), "set_paused", &true), NOT_ADMIN);
    assert_reject(e.call(verifier(), "set_paused", &true), NOT_ADMIN);
    assert_reject(e.call(stranger(), "set_verifier", &stranger()), NOT_ADMIN);
    assert_reject(e.call(verifier(), "set_verifier", &w1()), NOT_ADMIN);
}

#[test]
fn set_verifier_cannot_be_admin_and_rotates_rights() {
    let mut e = Env::new();
    assert_reject(e.call(admin(), "set_verifier", &admin()), SAME_ROLE);
    let r = ok(e.call(admin(), "set_verifier", &stranger()));
    assert_eq!(Env::events(&r), vec![Event::VerifierSet { verifier: stranger() }]);
    assert_reject(e.record(w1(), DAY, b"DE"), NOT_VERIFIER); // old verifier lost its rights
    let p = RecordWorkerParam { worker: w1(), vaa_tx: [1; 32], expires: ts(T0 + DAY), residence: *b"DE" };
    ok(e.call(stranger(), "record_worker", &p));
}

#[test]
fn admin_cannot_modify_any_task() {
    let mut e = Env::new();
    let id = e.proven_task();
    let before = e.task(id);
    assert_reject(e.call(admin(), "attest_release", &id), NOT_VERIFIER);
    assert_reject(e.call(admin(), "attest_refund", &AttestRefundParam { task_id: id, dispute_for_agent: true }), NOT_VERIFIER);
    assert_reject(e.call(admin(), "submit_proof", &SubmitProofParam { task_id: id, proof_hash: [1; 32] }), NOT_WORKER);
    assert_reject(e.call(admin(), "accept", &id), WORKER_NOT_VERIFIED);
    let rec = RecordWorkerParam { worker: admin(), vaa_tx: [1; 32], expires: ts(T0 + DAY), residence: *b"DE" };
    assert_reject(e.call(admin(), "record_worker", &rec), NOT_VERIFIER);
    // No admin-only task entrypoint exists at all.
    for name in ["delete_task", "cancel_task", "update_task", "force_release", "force_refund", "set_task"] {
        assert!(e.call(admin(), name, &id).is_err(), "{name} must not exist");
    }
    // The admin's real actions leave the task untouched.
    ok(e.call(admin(), "set_paused", &true));
    ok(e.call(admin(), "set_verifier", &stranger()));
    assert_eq!(e.task(id), before);
    assert_eq!(e.config().admin, admin());
}

// ========================================================== payable rejected

#[test]
fn every_entrypoint_rejects_attached_ccd_and_balance_stays_zero() {
    let mut e = Env::new();
    let id = e.proven_task();
    let one = Amount::from_ccd(1);
    let rec = RecordWorkerParam { worker: w2(), vaa_tx: [1; 32], expires: ts(T0 + DAY), residence: *b"DE" };
    let post = PostTaskParam { agent_token: TOKEN_OK, escrow: escrow(), wage: 1, deadline: ts(T0 + HOUR), country: *b"00" };
    let sp = SubmitProofParam { task_id: id, proof_hash: [1; 32] };
    let rf = AttestRefundParam { task_id: id, dispute_for_agent: true };
    let bc = BlindCommitParam { task_id: id, commit: [1; 32] };
    let br = BlindRevealParam { task_id: id, answer_hash: [1; 32], salt: [1; 32] };
    let aa = AcceptAsAgentParam { task_id: id, worker_token: TOKEN_WORKER_AGENT };
    let calls: Vec<(&str, AccountAddress, Vec<u8>)> = vec![
        ("accept_as_agent", worker_owner(), to_bytes(&aa)),
        ("set_paused", admin(), to_bytes(&true)),
        ("set_verifier", admin(), to_bytes(&stranger())),
        ("record_worker", verifier(), to_bytes(&rec)),
        ("post_task", agent_owner(), to_bytes(&post)),
        ("accept", w1(), to_bytes(&id)),
        ("submit_proof", w1(), to_bytes(&sp)),
        ("attest_release", verifier(), to_bytes(&id)),
        ("attest_refund", verifier(), to_bytes(&rf)),
        ("blind_commit", w1(), to_bytes(&bc)),
        ("blind_reveal", w1(), to_bytes(&br)),
        ("view_task", w1(), to_bytes(&id)),
        ("view_worker", w1(), to_bytes(&w1())),
        ("view_config", w1(), vec![]),
    ];
    let before = e.task(id);
    for (name, who, bytes) in calls {
        let r = e.call_raw(who, name, bytes, one);
        assert!(r.is_err(), "{name} accepted attached CCD");
    }
    assert_eq!(e.balance(), 0);
    assert_eq!(e.task(id), before, "rejected payable calls must not change state");
}

// ================================================================ record_worker

#[test]
fn record_worker_success_view_and_event() {
    let mut e = Env::new();
    let r = ok(e.record(w1(), 10 * DAY, b"DE"));
    assert_eq!(Env::events(&r), vec![Event::WorkerRecorded { worker: w1(), vaa_tx: [7; 32], expires: ts(T0 + 10 * DAY), residence: *b"DE" }]);
    let rec: WorkerRecord = e.view("view_worker", &w1()).unwrap();
    assert_eq!(rec, WorkerRecord { vaa_tx: [7; 32], expires: ts(T0 + 10 * DAY), residence: *b"DE" });
    ok(e.record(w1(), 20 * DAY, b"FR")); // overwrite renews
    let rec: WorkerRecord = e.view("view_worker", &w1()).unwrap();
    assert_eq!(rec.residence, *b"FR");
}

#[test]
fn record_worker_errors() {
    let mut e = Env::new();
    let p = RecordWorkerParam { worker: w1(), vaa_tx: [7; 32], expires: ts(T0 + DAY), residence: *b"DE" };
    assert_reject(e.call(stranger(), "record_worker", &p), NOT_VERIFIER);
    assert_reject(e.call(agent_owner(), "record_worker", &p), NOT_VERIFIER);
    let past = RecordWorkerParam { expires: ts(T0), ..p };
    assert_reject(e.call(verifier(), "record_worker", &past), INVALID_PARAM);
    let zero = RecordWorkerParam { worker: w1(), vaa_tx: [0; 32], expires: ts(T0 + DAY), residence: *b"DE" };
    assert_reject(e.call(verifier(), "record_worker", &zero), INVALID_PARAM);
}

#[test]
fn view_worker_unknown() {
    let e = Env::new();
    assert_reject(e.view::<WorkerRecord, _>("view_worker", &w1()), WORKER_NOT_FOUND);
}

// ==================================================================== post_task

#[test]
fn post_task_by_owner_and_by_registered_wallet() {
    let mut e = Env::new();
    let r = ok(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"DE"));
    assert_eq!(Env::events(&r), vec![Event::TaskPosted {
        task_id: 1, agent_token: TOKEN_OK, agent_account: agent_owner(), escrow: escrow(),
        wage: 1_500_000, deadline: ts(T0 + 2 * HOUR), country: *b"DE" }]);
    let t = e.task(1);
    assert_eq!(t.status, Status::Posted);
    assert_eq!(t.worker, None);
    assert_eq!(t.agent_account, agent_owner());
    ok(e.post_by(agent_wallet(), TOKEN_OK, 2 * HOUR, b"00"));
    assert_eq!(e.task(2).agent_account, agent_wallet());
    assert_eq!(e.config().next_task_id, 3);
    assert_eq!(e.balance(), 0);
}

#[test]
fn post_task_registry_checks() {
    let mut e = Env::new();
    assert_reject(e.post_by(agent_owner(), TOKEN_REVOKED, 2 * HOUR, b"00"), AGENT_NOT_ACTIVE);
    assert_reject(e.post_by(agent_owner(), TOKEN_UNKNOWN, 2 * HOUR, b"00"), AGENT_NOT_FOUND);
    assert_reject(e.post_by(stranger(), TOKEN_OK, 2 * HOUR, b"00"), NOT_AGENT_CONTROLLER);
    assert_reject(e.post_by(agent_owner(), TOKEN_OTHER, 2 * HOUR, b"00"), NOT_AGENT_CONTROLLER);
    // the wallet registered for TOKEN_OK does not control another token
    assert_reject(e.post_by(agent_wallet(), TOKEN_OTHER, 2 * HOUR, b"00"), NOT_AGENT_CONTROLLER);
    // registry unreachable: fail closed
    e.registry_call("set_broken", &true);
    assert_reject(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"00"), REGISTRY_CALL_FAILED);
    e.registry_call("set_broken", &false);
    ok(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"00"));
}

#[test]
fn post_task_param_errors() {
    let mut e = Env::new();
    let good = PostTaskParam { agent_token: TOKEN_OK, escrow: escrow(), wage: 5, deadline: ts(T0 + HOUR), country: *b"00" };
    assert_reject(e.call(agent_owner(), "post_task", &PostTaskParam { wage: 0, ..good }), INVALID_PARAM);
    assert_reject(e.call(agent_owner(), "post_task", &PostTaskParam { agent_token: 0, ..good }), INVALID_PARAM);
    assert_reject(e.call(agent_owner(), "post_task", &PostTaskParam { escrow: agent_owner(), ..good }), INVALID_PARAM);
    assert_reject(e.call(agent_owner(), "post_task", &PostTaskParam { deadline: ts(T0), ..good }), PAST_DEADLINE);
    assert_reject(e.call_raw(agent_owner(), "post_task", vec![1u8, 2, 3], Amount::zero()), -1);
}

#[test]
fn post_task_from_contract_sender_rejected() {
    let mut e = Env::new();
    let p = PostTaskParam { agent_token: TOKEN_OK, escrow: escrow(), wage: 5, deadline: ts(T0 + HOUR), country: *b"00" };
    let r = e.chain.contract_update(Signer::with_one_key(), agent_owner(), Address::Contract(e.registry), energy(), UpdateContractPayload {
        address: e.policy,
        receive_name: OwnedReceiveName::new_unchecked("qhands_policy.post_task".into()),
        message: OwnedParameter::from_serial(&p).unwrap(),
        amount: Amount::zero(),
    });
    assert_reject(r, SENDER_NOT_ACCOUNT);
}

#[test]
fn view_task_unknown() {
    let e = Env::new();
    assert_reject(e.view::<Task, _>("view_task", &42u64), TASK_NOT_FOUND);
}

// ===================================================================== accept

#[test]
fn accept_success() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    let id = e.post();
    let r = ok(e.accept(w1(), id));
    assert_eq!(Env::events(&r), vec![Event::TaskAccepted { task_id: id, worker: w1() }]);
    let t = e.task(id);
    assert_eq!(t.status, Status::Accepted);
    assert_eq!(t.worker, Some(w1()));
}

#[test]
fn accept_requires_verified_unexpired_worker() {
    let mut e = Env::new();
    let id = e.post();
    assert_reject(e.accept(w1(), id), WORKER_NOT_VERIFIED);
    ok(e.record(w1(), HOUR, b"DE"));
    e.tick(HOUR + 1000); // record expired, task deadline (2 h) still open
    assert_reject(e.accept(w1(), id), WORKER_EXPIRED);
    ok(e.record(w1(), 30 * DAY, b"DE")); // renewal works
    ok(e.accept(w1(), id));
}

#[test]
fn accept_residence_geofence() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"FR"));
    ok(e.record(w2(), 30 * DAY, b"DE"));
    ok(e.record(w3(), 30 * DAY, b"00"));
    ok(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"DE"));
    assert_reject(e.accept(w1(), 1), WRONG_RESIDENCE);
    assert_reject(e.accept(w3(), 1), WRONG_RESIDENCE); // unknown residence never satisfies a country
    ok(e.accept(w2(), 1));
    let id = e.post(); // country 00 = anywhere
    ok(e.accept(w3(), id));
}

#[test]
fn accept_self_dealing_and_escrow() {
    let mut e = Env::new();
    ok(e.record(agent_owner(), 30 * DAY, b"DE"));
    ok(e.record(escrow(), 30 * DAY, b"DE"));
    let id = e.post();
    assert_reject(e.accept(agent_owner(), id), SELF_DEALING);
    assert_reject(e.accept(escrow(), id), SELF_DEALING);
    ok(e.record(agent_wallet(), 30 * DAY, b"DE"));
    ok(e.post_by(agent_wallet(), TOKEN_OK, 2 * HOUR, b"00"));
    assert_reject(e.accept(agent_wallet(), id + 1), SELF_DEALING);
}

#[test]
fn accept_past_deadline_status_and_unknown() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    ok(e.record(w2(), 30 * DAY, b"DE"));
    let id = e.post();
    assert_reject(e.accept(w1(), 99), TASK_NOT_FOUND);
    ok(e.accept(w1(), id));
    assert_reject(e.accept(w2(), id), BAD_STATUS);
    let late = e.post();
    e.tick(2 * HOUR + 1000);
    assert_reject(e.accept(w2(), late), PAST_DEADLINE);
}

// ================================================================= submit_proof

#[test]
fn submit_proof_success() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    let id = e.post();
    ok(e.accept(w1(), id));
    let r = ok(e.proof(w1(), id));
    assert_eq!(Env::events(&r), vec![Event::ProofSubmitted { task_id: id, worker: w1(), proof_hash: [9; 32] }]);
    let t = e.task(id);
    assert_eq!(t.status, Status::ProofSubmitted);
    assert_eq!(t.proof_hash, Some([9; 32]));
}

#[test]
fn submit_proof_errors() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    ok(e.record(w2(), 30 * DAY, b"DE"));
    let id = e.post();
    assert_reject(e.proof(w1(), id), NOT_WORKER); // not accepted yet
    assert_reject(e.proof(w1(), 99), TASK_NOT_FOUND);
    ok(e.accept(w1(), id));
    assert_reject(e.proof(w2(), id), NOT_WORKER);
    assert_reject(e.call(w1(), "submit_proof", &SubmitProofParam { task_id: id, proof_hash: [0; 32] }), INVALID_PARAM);
    ok(e.proof(w1(), id));
    assert_reject(e.proof(w1(), id), BAD_STATUS);
}

#[test]
fn submit_proof_past_deadline() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    let id = e.post();
    ok(e.accept(w1(), id));
    e.tick(2 * HOUR + 1000);
    assert_reject(e.proof(w1(), id), PAST_DEADLINE);
}

// ================================================================ attest_release

#[test]
fn full_success_path_release() {
    let mut e = Env::new();
    let id = e.proven_task();
    let r = ok(e.release(id));
    assert_eq!(Env::events(&r), vec![Event::Released { task_id: id, worker: w1() }]);
    assert_eq!(e.task(id).status, Status::Released);
    assert_eq!(e.balance(), 0);
    assert_reject(e.release(id), BAD_STATUS);
}

#[test]
fn attest_release_errors() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    let id = e.post();
    assert_reject(e.call(stranger(), "attest_release", &id), NOT_VERIFIER);
    assert_reject(e.call(w1(), "attest_release", &id), NOT_VERIFIER);
    assert_reject(e.call(agent_owner(), "attest_release", &id), NOT_VERIFIER);
    assert_reject(e.release(id), BAD_STATUS); // Posted
    ok(e.accept(w1(), id));
    assert_reject(e.release(id), BAD_STATUS); // Accepted, no proof
    assert_reject(e.release(99), TASK_NOT_FOUND);
}

#[test]
fn attest_release_rechecks_worker_expiry_at_payment_time() {
    let mut e = Env::new();
    ok(e.record(w1(), HOUR, b"DE"));
    let id = e.post();
    ok(e.accept(w1(), id));
    ok(e.proof(w1(), id));
    e.tick(HOUR + 1000); // the record lapses after the proof, before payment
    assert_reject(e.release(id), WORKER_EXPIRED);
    assert_eq!(e.task(id).status, Status::ProofSubmitted);
    ok(e.record(w1(), 30 * DAY, b"DE")); // renewal unblocks the release
    ok(e.release(id));
}

#[test]
fn attest_release_rechecks_residence() {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    ok(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"DE"));
    ok(e.accept(w1(), 1));
    ok(e.proof(w1(), 1));
    ok(e.record(w1(), 30 * DAY, b"FR")); // verifier re-records a different residence
    assert_reject(e.release(1), WRONG_RESIDENCE);
}

#[test]
fn attest_release_rechecks_agent_token() {
    let mut e = Env::new();
    let id = e.proven_task();
    e.set_agent(TOKEN_OK, agent_owner(), Some(agent_wallet()), 1); // revoked after posting
    assert_reject(e.release(id), AGENT_NOT_ACTIVE);
    e.set_agent(TOKEN_OK, agent_owner(), Some(agent_wallet()), 0);
    e.registry_call("set_broken", &true);
    assert_reject(e.release(id), REGISTRY_CALL_FAILED);
    e.registry_call("set_broken", &false);
    ok(e.release(id));
}

// ================================================================ attest_refund

#[test]
fn refund_after_timeout_without_proof() {
    let mut e = Env::new();
    ok(e.record(w1(), 90 * DAY, b"DE"));
    let id = e.post();
    ok(e.accept(w1(), id));
    e.tick(2 * HOUR + 1000); // just past the deadline
    assert_reject(e.refund(id, false), REFUND_NOT_DUE);
    e.tick(DAY); // past deadline + 24 h
    let r = ok(e.refund(id, false));
    assert_eq!(Env::events(&r), vec![Event::Refunded { task_id: id, dispute_for_agent: false }]);
    assert_eq!(e.task(id).status, Status::Refunded);
    assert_reject(e.refund(id, false), BAD_STATUS);
}

#[test]
fn refund_of_never_accepted_task_after_timeout() {
    let mut e = Env::new();
    let id = e.post();
    e.tick(2 * HOUR + DAY + 1000);
    ok(e.refund(id, false));
}

#[test]
fn refund_by_timeout_blocked_when_proof_exists() {
    let mut e = Env::new();
    let id = e.proven_task();
    e.tick(2 * HOUR + DAY + 1000);
    assert_reject(e.refund(id, false), REFUND_NOT_DUE);
}

#[test]
fn refund_on_dispute_for_agent() {
    let mut e = Env::new();
    let id = e.proven_task();
    let r = ok(e.refund(id, true));
    assert_eq!(Env::events(&r), vec![Event::Refunded { task_id: id, dispute_for_agent: true }]);
    assert_eq!(e.task(id).status, Status::Refunded);
    assert_reject(e.release(id), BAD_STATUS);
}

#[test]
fn refund_errors() {
    let mut e = Env::new();
    let id = e.post();
    assert_reject(e.call(stranger(), "attest_refund", &AttestRefundParam { task_id: id, dispute_for_agent: true }), NOT_VERIFIER);
    assert_reject(e.refund(id, true), REFUND_NOT_DUE); // a dispute needs a worker
    assert_reject(e.refund(id, false), REFUND_NOT_DUE); // too early
    assert_reject(e.refund(77, false), TASK_NOT_FOUND);
    let done = e.proven_task();
    ok(e.release(done));
    assert_reject(e.refund(done, true), BAD_STATUS); // released tasks cannot be refunded
}

// ===================================================================== blind

fn commit_for(answer: u8, salt: u8) -> ([u8; 32], [u8; 32], [u8; 32]) {
    let a = [answer; 32];
    let s = [salt; 32];
    (a, s, sha(a, s))
}

fn blind_setup() -> (Env, u64) {
    let mut e = Env::new();
    ok(e.record(w1(), 30 * DAY, b"DE"));
    ok(e.record(w2(), 30 * DAY, b"DE"));
    ok(e.record(w3(), 30 * DAY, b"DE"));
    let id = e.post();
    (e, id)
}

fn commit(e: &mut Env, w: AccountAddress, id: u64, c: [u8; 32]) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    e.call(w, "blind_commit", &BlindCommitParam { task_id: id, commit: c })
}
fn reveal(e: &mut Env, w: AccountAddress, id: u64, a: [u8; 32], s: [u8; 32]) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    e.call(w, "blind_reveal", &BlindRevealParam { task_id: id, answer_hash: a, salt: s })
}

#[test]
fn blind_match() {
    let (mut e, id) = blind_setup();
    let (a1, s1, c1) = commit_for(5, 1);
    let (a2, s2, c2) = commit_for(5, 2);
    let r = ok(commit(&mut e, w1(), id, c1));
    assert_eq!(Env::events(&r), vec![Event::BlindCommitted { task_id: id, worker: w1() }]);
    ok(commit(&mut e, w2(), id, c2));
    let r = ok(reveal(&mut e, w1(), id, a1, s1));
    assert_eq!(Env::events(&r), vec![Event::BlindRevealed { task_id: id, worker: w1() }]);
    assert_eq!(e.task(id).blind.unwrap().matched, None);
    let r = ok(reveal(&mut e, w2(), id, a2, s2));
    assert_eq!(Env::events(&r), vec![Event::BlindRevealed { task_id: id, worker: w2() }, Event::BlindResolved { task_id: id, matched: true }]);
    let b = e.task(id).blind.unwrap();
    assert_eq!(b.matched, Some(true));
    assert_eq!((b.reveal_a, b.reveal_b), (Some(a1), Some(a2)));
}

#[test]
fn blind_mismatch() {
    let (mut e, id) = blind_setup();
    let (a1, s1, c1) = commit_for(5, 1);
    let (a2, s2, c2) = commit_for(6, 2);
    ok(commit(&mut e, w1(), id, c1));
    ok(commit(&mut e, w2(), id, c2));
    ok(reveal(&mut e, w2(), id, a2, s2)); // reveal order is free
    let r = ok(reveal(&mut e, w1(), id, a1, s1));
    assert!(Env::events(&r).contains(&Event::BlindResolved { task_id: id, matched: false }));
    assert_eq!(e.task(id).blind.unwrap().matched, Some(false));
}

#[test]
fn blind_reveal_before_both_commits() {
    let (mut e, id) = blind_setup();
    let (a1, s1, c1) = commit_for(5, 1);
    assert_reject(reveal(&mut e, w1(), id, a1, s1), NO_COMMIT); // no blind check yet
    ok(commit(&mut e, w1(), id, c1));
    assert_reject(reveal(&mut e, w1(), id, a1, s1), REVEAL_TOO_EARLY);
    assert_eq!(e.task(id).blind.unwrap().reveal_a, None);
}

#[test]
fn blind_commit_errors() {
    let (mut e, id) = blind_setup();
    let (_, _, c1) = commit_for(5, 1);
    let (_, _, c2) = commit_for(5, 2);
    let (_, _, c3) = commit_for(5, 3);
    assert_reject(commit(&mut e, stranger(), id, c1), WORKER_NOT_VERIFIED);
    assert_reject(commit(&mut e, w1(), 99, c1), TASK_NOT_FOUND);
    ok(commit(&mut e, w1(), id, c1));
    assert_reject(commit(&mut e, w1(), id, c2), ALREADY_COMMITTED);
    ok(commit(&mut e, w2(), id, c2));
    assert_reject(commit(&mut e, w3(), id, c3), BLIND_FULL);
}

#[test]
fn blind_commit_self_dealing_wrong_residence_and_deadline() {
    let mut e = Env::new();
    ok(e.record(agent_owner(), 30 * DAY, b"DE"));
    ok(e.record(w1(), 30 * DAY, b"FR"));
    ok(e.record(w2(), 30 * DAY, b"DE"));
    ok(e.post_by(agent_owner(), TOKEN_OK, 2 * HOUR, b"DE"));
    let (_, _, c) = commit_for(1, 1);
    assert_reject(commit(&mut e, agent_owner(), 1, c), SELF_DEALING);
    assert_reject(commit(&mut e, w1(), 1, c), WRONG_RESIDENCE);
    e.tick(2 * HOUR + 1000);
    assert_reject(commit(&mut e, w2(), 1, c), PAST_DEADLINE);
}

#[test]
fn blind_commit_closed_after_release() {
    let mut e = Env::new();
    let id = e.proven_task();
    ok(e.release(id));
    ok(e.record(w2(), 30 * DAY, b"DE"));
    let (_, _, c) = commit_for(1, 1);
    assert_reject(commit(&mut e, w2(), id, c), BAD_STATUS);
}

#[test]
fn blind_reveal_errors() {
    let (mut e, id) = blind_setup();
    let (a1, s1, c1) = commit_for(5, 1);
    let (a2, s2, c2) = commit_for(5, 2);
    ok(commit(&mut e, w1(), id, c1));
    ok(commit(&mut e, w2(), id, c2));
    assert_reject(reveal(&mut e, w3(), id, a1, s1), NO_COMMIT); // outsider
    assert_reject(reveal(&mut e, w1(), id, a1, s2), BAD_REVEAL); // wrong salt
    assert_reject(reveal(&mut e, w1(), id, [4u8; 32], s1), BAD_REVEAL); // wrong answer
    assert_reject(reveal(&mut e, w1(), 99, a1, s1), TASK_NOT_FOUND);
    ok(reveal(&mut e, w1(), id, a1, s1));
    assert_reject(reveal(&mut e, w1(), id, a1, s1), ALREADY_REVEALED);
    assert_reject(reveal(&mut e, w2(), id, a1, s1), BAD_REVEAL); // another worker's opening does not fit
    ok(reveal(&mut e, w2(), id, a2, s2));
}

#[test]
fn blind_does_not_change_task_payment_status() {
    let (mut e, id) = blind_setup();
    let (_, _, c1) = commit_for(5, 1);
    ok(commit(&mut e, w1(), id, c1));
    assert_eq!(e.task(id).status, Status::Posted);
    assert_eq!(e.balance(), 0);
}

// ================================================================ accept_as_agent (A2A)

fn accept_agent(e: &mut Env, who: AccountAddress, id: u64, token: u64) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    e.call(who, "accept_as_agent", &AcceptAsAgentParam { task_id: id, worker_token: token })
}

#[test]
fn a2a_accept_by_token_owner_and_by_agent_wallet() {
    for who in [worker_owner(), worker_wallet()] {
        let mut e = Env::new();
        let id = e.post();
        let r = ok(accept_agent(&mut e, who, id, TOKEN_WORKER_AGENT));
        assert_eq!(
            Env::events(&r),
            vec![Event::TaskAcceptedByAgent { task_id: id, worker: who, worker_token: TOKEN_WORKER_AGENT, poster_token: TOKEN_OK }]
        );
        let t = e.task(id);
        assert_eq!(t.status, Status::Accepted);
        assert_eq!(t.worker, Some(who));
        assert_eq!(t.worker_token, Some(TOKEN_WORKER_AGENT));
        assert_eq!(e.balance(), 0);
    }
}

#[test]
fn a2a_full_path_agent_worker_proof_and_release_needs_no_human_record() {
    let mut e = Env::new();
    let id = e.post();
    ok(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT));
    ok(e.proof(worker_owner(), id));
    // the human worker path is untouched: the agent worker has no V1 record and none is needed
    assert!(e.view::<WorkerRecord, _>("view_worker", &worker_owner()).is_err());
    let r = ok(e.release(id));
    assert_eq!(Env::events(&r), vec![Event::Released { task_id: id, worker: worker_owner() }]);
    assert_eq!(e.task(id).status, Status::Released);
}

#[test]
fn a2a_release_rechecks_worker_token_is_still_active() {
    let mut e = Env::new();
    let id = e.post();
    ok(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT));
    ok(e.proof(worker_owner(), id));
    e.set_agent(TOKEN_WORKER_AGENT, worker_owner(), Some(worker_wallet()), 1); // revoked
    assert_reject(e.release(id), AGENT_NOT_ACTIVE);
    assert_eq!(e.task(id).status, Status::ProofSubmitted);
}

#[test]
fn a2a_self_dealing_by_token() {
    let mut e = Env::new();
    let id = e.post();
    // the posting agent's own token, even from its own owner
    assert_reject(accept_agent(&mut e, agent_owner(), id, TOKEN_OK), SELF_DEALING_TOKEN);
    assert_reject(accept_agent(&mut e, agent_wallet(), id, TOKEN_OK), SELF_DEALING_TOKEN);
    assert_eq!(e.task(id).status, Status::Posted);
}

#[test]
fn a2a_self_dealing_by_owner_account() {
    let mut e = Env::new();
    let id = e.post();
    // another token, but owned by the same owner account as the posting token
    assert_reject(accept_agent(&mut e, agent_owner(), id, TOKEN_SAME_OWNER), SELF_DEALING_OWNER);
    // a token of another owner whose agent wallet is the poster's owner
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_WALLET_IS_POSTER), SELF_DEALING_OWNER);
    // the poster's agent wallet cannot take its own task with a token it controls either
    e.set_agent(TOKEN_OTHER, agent_wallet(), None, 0);
    assert_reject(accept_agent(&mut e, agent_wallet(), id, TOKEN_OTHER), SELF_DEALING_OWNER);
    // ownership of the posting token moved to the worker's owner after posting: the check reads it now
    e.set_agent(TOKEN_OK, worker_owner(), None, 0);
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT), SELF_DEALING_OWNER);
    assert_eq!(e.task(id).status, Status::Posted);
}

#[test]
fn a2a_token_and_controller_checks() {
    let mut e = Env::new();
    let id = e.post();
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_UNKNOWN), AGENT_NOT_FOUND);
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_REVOKED), AGENT_NOT_ACTIVE);
    assert_reject(accept_agent(&mut e, stranger(), id, TOKEN_WORKER_AGENT), NOT_AGENT_CONTROLLER);
    assert_reject(accept_agent(&mut e, worker_owner(), id, 0), INVALID_PARAM);
    assert_eq!(e.task(id).status, Status::Posted);
}

#[test]
fn a2a_status_deadline_unknown_task_contract_sender_and_registry_down() {
    let mut e = Env::new();
    let id = e.post();
    assert_reject(accept_agent(&mut e, worker_owner(), 999, TOKEN_WORKER_AGENT), TASK_NOT_FOUND);
    // registry unreachable: fail closed
    e.registry_call("set_broken", &true);
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT), REGISTRY_CALL_FAILED);
    e.registry_call("set_broken", &false);
    ok(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT));
    // second take
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT), BAD_STATUS);
    // deadline
    let id2 = e.post();
    e.tick(3 * HOUR);
    assert_reject(accept_agent(&mut e, worker_owner(), id2, TOKEN_WORKER_AGENT), PAST_DEADLINE);
}

#[test]
fn a2a_human_accept_is_unchanged_and_blocks_agent_take() {
    let mut e = Env::new();
    ok(e.record(w1(), DAY, b"DE"));
    let id = e.post();
    ok(e.accept(w1(), id));
    assert_eq!(e.task(id).worker_token, None);
    assert_reject(accept_agent(&mut e, worker_owner(), id, TOKEN_WORKER_AGENT), BAD_STATUS);
}
