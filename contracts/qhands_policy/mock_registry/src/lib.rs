#![no_std]
//! TEST-ONLY mock CIS-8004 registry for the qhands_policy tests.
//!
//! `agentOf` returns the byte layout the real registry `<12802,0>` returns:
//! `Option<AgentView>` = flag byte (0 None, 1 Some), then token id (0x08 +
//! u64 LE), owner (32 bytes), agent_uri (Option<String>), metadata_hash
//! (Option<[u8;32]>), external_reference (Option<ExtRef>), agent_wallet
//! (Option<AccountAddress>), status (u8: 0 Active, 1 Revoked).
//! `set_agent` is test setup. NEVER deploy this contract to any network.

use concordium_std::*;

#[derive(Debug, PartialEq, Eq, Reject, Serial, Deserial, SchemaType)]
pub enum MockError {
    #[from(ParseError)]
    ParseError,
    Invalid,
}

#[derive(Debug, Clone, Serial, Deserial, SchemaType)]
pub struct MockAgent {
    pub owner: AccountAddress,
    pub wallet: Option<AccountAddress>,
    pub status: u8,
}

#[derive(Debug, Serial, Deserial, SchemaType)]
pub struct SetAgentParam {
    pub token_id: u64,
    pub owner: AccountAddress,
    pub wallet: Option<AccountAddress>,
    pub status: u8,
}

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
pub struct State<S: HasStateApi = StateApi> {
    agents: StateMap<u64, MockAgent, S>,
    broken: bool,
}

#[init(contract = "hands_mock_registry")]
fn contract_init(_ctx: &InitContext, state_builder: &mut StateBuilder) -> InitResult<State> {
    Ok(State { agents: state_builder.new_map(), broken: false })
}

#[receive(
    contract = "hands_mock_registry",
    name = "set_agent",
    parameter = "SetAgentParam",
    error = "MockError",
    mutable
)]
fn contract_set_agent(ctx: &ReceiveContext, host: &mut Host<State>) -> Result<(), MockError> {
    let p: SetAgentParam = ctx.parameter_cursor().get()?;
    ensure!(p.status <= 1, MockError::Invalid);
    host.state_mut()
        .agents
        .insert(p.token_id, MockAgent { owner: p.owner, wallet: p.wallet, status: p.status });
    Ok(())
}

/// Test-only switch: while true, `agentOf` rejects (registry unreachable).
#[receive(
    contract = "hands_mock_registry",
    name = "set_broken",
    parameter = "bool",
    error = "MockError",
    mutable
)]
fn contract_set_broken(ctx: &ReceiveContext, host: &mut Host<State>) -> Result<(), MockError> {
    let b: bool = ctx.parameter_cursor().get()?;
    host.state_mut().broken = b;
    Ok(())
}

#[derive(Serial)]
struct View {
    token: [u8; 9],
    owner: AccountAddress,
    agent_uri: Option<String>,
    metadata_hash: Option<[u8; 32]>,
    external_reference: Option<u8>,
    agent_wallet: Option<AccountAddress>,
    status: u8,
}

#[receive(
    contract = "hands_mock_registry",
    name = "agentOf",
    parameter = "[u8; 9]",
    error = "MockError",
    return_value = "Option<[u8; 9]>"
)]
fn contract_agent_of(ctx: &ReceiveContext, host: &Host<State>) -> Result<Option<View>, MockError> {
    ensure!(!host.state().broken, MockError::Invalid);
    let param: [u8; 9] = ctx.parameter_cursor().get()?;
    if param[0] != 8 {
        return Ok(None);
    }
    let mut id = [0u8; 8];
    id.copy_from_slice(&param[1..9]);
    let id = u64::from_le_bytes(id);
    Ok(host.state().agents.get(&id).map(|a| View {
        token: param,
        owner: a.owner,
        agent_uri: None,
        metadata_hash: None,
        external_reference: None,
        agent_wallet: a.wallet,
        status: a.status,
    }))
}
