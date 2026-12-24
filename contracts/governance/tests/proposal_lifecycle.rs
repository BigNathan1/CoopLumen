use cooplumen_governance::{
    GovernanceContract, GovernanceContractClient, GovernanceError, ProposalStatus, VoteChoice,
};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{vec, Address, Env, String};

const START_TIME: u64 = 1_000_000;
const VOTING_PERIOD: u64 = 60;

fn configured_contract() -> (Env, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START_TIME);

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let contract = env.register(GovernanceContract, ());

    GovernanceContractClient::new(&env, &contract).initialize(
        &admin,
        &token,
        &VOTING_PERIOD,
        &5_000,
        &1_000,
        &0,
    );

    (env, token, contract)
}

#[test]
fn proposal_vote_execute_flow_persists_every_transition() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let token_admin = StellarAssetClient::new(&env, &token);
    let proposer = Address::generate(&env);
    let voter_for = Address::generate(&env);
    let voter_against = Address::generate(&env);
    let executor = Address::generate(&env);

    token_admin.mint(&voter_for, &600);
    token_admin.mint(&voter_against, &100);

    let proposal_id = client.create_proposal(
        &proposer,
        &String::from_str(&env, "Fund the community clinic"),
        &String::from_str(&env, "Release the approved grant in one payment"),
        &vec![&env, String::from_str(&env, "disburse_treasury:500")],
    );

    let created = client.get_proposal(&proposal_id);
    assert_eq!(created.status, ProposalStatus::Active);
    assert_eq!(created.votes_for, 0);
    assert_eq!(created.votes_against, 0);

    client.cast_vote(&proposal_id, &VoteChoice::For, &voter_for);
    client.cast_vote(&proposal_id, &VoteChoice::Against, &voter_against);

    let voted = client.get_proposal(&proposal_id);
    assert_eq!(voted.votes_for, 600);
    assert_eq!(voted.votes_against, 100);
    assert_eq!(client.get_vote(&proposal_id, &voter_for).weight, 600);
    assert_eq!(
        client.get_vote(&proposal_id, &voter_against).choice,
        VoteChoice::Against
    );

    env.ledger().set_timestamp(START_TIME + VOTING_PERIOD + 1);
    assert_eq!(
        client.finalize_proposal(&proposal_id),
        ProposalStatus::Passed
    );

    client.execute_proposal(&proposal_id, &executor);
    assert_eq!(
        client.get_proposal(&proposal_id).status,
        ProposalStatus::Executed
    );
}

#[test]
fn passed_proposal_below_quorum_cannot_execute() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let voter = Address::generate(&env);
    let executor = Address::generate(&env);

    StellarAssetClient::new(&env, &token).mint(&voter, &400);

    let proposal_id = client.create_proposal(
        &Address::generate(&env),
        &String::from_str(&env, "Small grant"),
        &String::from_str(&env, "This ballot passes but lacks participation"),
        &vec![&env, String::from_str(&env, "disburse_treasury:50")],
    );
    client.cast_vote(&proposal_id, &VoteChoice::For, &voter);

    env.ledger().set_timestamp(START_TIME + VOTING_PERIOD + 1);
    assert_eq!(
        client.finalize_proposal(&proposal_id),
        ProposalStatus::Passed
    );

    let error = client
        .try_execute_proposal(&proposal_id, &executor)
        .unwrap_err()
        .unwrap();
    assert_eq!(error, GovernanceError::InsufficientQuorum);
    assert_eq!(
        client.get_proposal(&proposal_id).status,
        ProposalStatus::Passed
    );
}

#[test]
fn rejected_proposal_cannot_execute() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let voter_for = Address::generate(&env);
    let voter_against = Address::generate(&env);
    let executor = Address::generate(&env);

    let token_admin = StellarAssetClient::new(&env, &token);
    token_admin.mint(&voter_for, &200);
    token_admin.mint(&voter_against, &600);

    let proposal_id = client.create_proposal(
        &Address::generate(&env),
        &String::from_str(&env, "Controversial proposal"),
        &String::from_str(&env, "This proposal receives majority against votes"),
        &vec![&env, String::from_str(&env, "action:noop")],
    );

    client.cast_vote(&proposal_id, &VoteChoice::For, &voter_for);
    client.cast_vote(&proposal_id, &VoteChoice::Against, &voter_against);

    env.ledger().set_timestamp(START_TIME + VOTING_PERIOD + 1);
    assert_eq!(
        client.finalize_proposal(&proposal_id),
        ProposalStatus::Rejected
    );

    let error = client
        .try_execute_proposal(&proposal_id, &executor)
        .unwrap_err()
        .unwrap();
    assert_eq!(error, GovernanceError::ProposalExecutionFailed);
    assert_eq!(
        client.get_proposal(&proposal_id).status,
        ProposalStatus::Rejected
    );
}

#[test]
fn delegation_and_undelegation_lifecycle() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let delegator = Address::generate(&env);
    let delegatee = Address::generate(&env);
    let token_admin = StellarAssetClient::new(&env, &token);

    token_admin.mint(&delegator, &300);
    token_admin.mint(&delegatee, &200);

    // Initial delegation
    client.delegate(&delegator, &delegatee);
    assert_eq!(client.get_delegation(&delegator), Some(delegatee.clone()));
    assert_eq!(
        client.get_delegators(&delegatee),
        vec![&env, delegator.clone()]
    );

    // Delegator revokes delegation
    client.undelegate(&delegator);
    assert_eq!(client.get_delegation(&delegator), None);
    assert_eq!(client.get_delegators(&delegatee).len(), 0);

    // Re-delegation works cleanly
    client.delegate(&delegator, &delegatee);
    assert_eq!(client.get_delegation(&delegator), Some(delegatee.clone()));
    assert_eq!(
        client.get_delegators(&delegatee),
        vec![&env, delegator.clone()]
    );
}

#[test]
fn proposal_creation_and_initialization_input_validation() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START_TIME);

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let contract = env.register(GovernanceContract, ());
    let client = GovernanceContractClient::new(&env, &contract);

    // Invalid zero voting period rejected
    let err_period = client
        .try_initialize(&admin, &token, &0, &5_000, &1_000, &0)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_period, GovernanceError::InvalidInput);

    // Invalid quorum bps > 10000 rejected
    let err_quorum = client
        .try_initialize(&admin, &token, &VOTING_PERIOD, &10_001, &1_000, &0)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_quorum, GovernanceError::InvalidInput);

    // Invalid non-positive total supply rejected
    let err_supply = client
        .try_initialize(&admin, &token, &VOTING_PERIOD, &5_000, &0, &0)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_supply, GovernanceError::InvalidInput);

    // Successful initialization
    client.initialize(&admin, &token, &VOTING_PERIOD, &5_000, &1_000, &0);

    // Re-initialization rejected
    let err_reinit = client
        .try_initialize(&admin, &token, &VOTING_PERIOD, &5_000, &1_000, &0)
        .unwrap_err()
        .unwrap();
    assert_eq!(err_reinit, GovernanceError::AlreadyInitialized);

    // Proposal creation with empty title rejected
    let err_title = client
        .try_create_proposal(
            &Address::generate(&env),
            &String::from_str(&env, ""),
            &String::from_str(&env, "Non-empty description"),
            &vec![&env],
        )
        .unwrap_err()
        .unwrap();
    assert_eq!(err_title, GovernanceError::InvalidInput);
}

fn create_simple_proposal(env: &Env, client: &GovernanceContractClient, proposer: &Address) -> u64 {
    client.create_proposal(
        proposer,
        &String::from_str(env, "Typo in the amount"),
        &String::from_str(env, "Withdraw and recreate with the right figure"),
        &vec![env, String::from_str(env, "action:noop")],
    )
}

#[test]
fn proposer_can_cancel_before_any_vote_and_cancelled_is_terminal() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let proposer = Address::generate(&env);
    let voter = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&voter, &600);

    let proposal_id = create_simple_proposal(&env, &client, &proposer);
    client.cancel_proposal(&proposal_id, &proposer);

    assert_eq!(
        client.get_proposal(&proposal_id).status,
        ProposalStatus::Cancelled
    );
    assert_eq!(client.get_analytics().cancelled_proposals, 1);

    // Vote after cancel is rejected.
    let error = client
        .try_cast_vote(&proposal_id, &VoteChoice::For, &voter)
        .unwrap_err()
        .unwrap();
    assert_eq!(error, GovernanceError::ProposalNotActive);

    // Finalising and re-cancelling are rejected too.
    env.ledger().set_timestamp(START_TIME + VOTING_PERIOD + 1);
    assert_eq!(
        client
            .try_finalize_proposal(&proposal_id)
            .unwrap_err()
            .unwrap(),
        GovernanceError::ProposalNotActive
    );
    assert_eq!(
        client
            .try_cancel_proposal(&proposal_id, &proposer)
            .unwrap_err()
            .unwrap(),
        GovernanceError::ProposalNotActive
    );
}

#[test]
fn non_proposer_cannot_cancel() {
    let (env, _token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let proposer = Address::generate(&env);
    let stranger = Address::generate(&env);

    let proposal_id = create_simple_proposal(&env, &client, &proposer);
    let error = client
        .try_cancel_proposal(&proposal_id, &stranger)
        .unwrap_err()
        .unwrap();
    assert_eq!(error, GovernanceError::Unauthorized);
    assert_eq!(
        client.get_proposal(&proposal_id).status,
        ProposalStatus::Active
    );
}

#[test]
fn cancel_after_a_vote_is_rejected() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let proposer = Address::generate(&env);
    let voter = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&voter, &10);

    let proposal_id = create_simple_proposal(&env, &client, &proposer);
    client.cast_vote(&proposal_id, &VoteChoice::Against, &voter);

    let error = client
        .try_cancel_proposal(&proposal_id, &proposer)
        .unwrap_err()
        .unwrap();
    assert_eq!(error, GovernanceError::ProposalHasVotes);
    assert_eq!(
        client.get_proposal(&proposal_id).status,
        ProposalStatus::Active
    );
}

#[test]
fn executed_config_proposal_changes_rules_for_later_proposals_only() {
    let (env, token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let proposer = Address::generate(&env);
    let voter = Address::generate(&env);
    let executor = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&voter, &600);

    // In-flight proposal under the original rules: quorum 5_000 bps of the
    // 1_000 supply requires 500 participation; it only gets 400.
    let small_voter = Address::generate(&env);
    StellarAssetClient::new(&env, &token).mint(&small_voter, &400);
    let in_flight = create_simple_proposal(&env, &client, &proposer);
    client.cast_vote(&in_flight, &VoteChoice::For, &small_voter);
    assert_eq!(client.get_proposal_quorum(&in_flight), 5_000);

    // Config proposal: quorum 5_000 -> 1_000 bps, period 60 -> 120s.
    let config_proposal = client.create_config_proposal(
        &proposer,
        &String::from_str(&env, "Lower quorum, longer voting"),
        &String::from_str(&env, "Rule change"),
        &Some(1_000),
        &Some(120),
    );
    assert_eq!(
        client
            .get_config_change(&config_proposal)
            .unwrap()
            .new_quorum_bps,
        Some(1_000)
    );
    client.cast_vote(&config_proposal, &VoteChoice::For, &voter);

    env.ledger().set_timestamp(START_TIME + VOTING_PERIOD + 1);
    assert_eq!(client.finalize_proposal(&in_flight), ProposalStatus::Passed);
    assert_eq!(
        client.finalize_proposal(&config_proposal),
        ProposalStatus::Passed
    );
    client.execute_proposal(&config_proposal, &executor);

    let config = client.get_config();
    assert_eq!(config.quorum_bps, 1_000);
    assert_eq!(config.voting_period, 120);
    assert!(client.get_config_change(&config_proposal).is_none());

    // The in-flight proposal keeps its original quorum snapshot: 400
    // participation would clear the new 1_000 bps bar (100) but not the
    // original 5_000 bps bar (500), and its window is unchanged.
    assert_eq!(
        client.get_proposal(&in_flight).voting_ends_at,
        START_TIME + VOTING_PERIOD
    );
    assert_eq!(
        client
            .try_execute_proposal(&in_flight, &executor)
            .unwrap_err()
            .unwrap(),
        GovernanceError::InsufficientQuorum
    );

    // Proposals created afterwards use the new rules.
    let later = create_simple_proposal(&env, &client, &proposer);
    let later_proposal = client.get_proposal(&later);
    assert_eq!(client.get_proposal_quorum(&later), 1_000);
    assert_eq!(
        later_proposal.voting_ends_at,
        START_TIME + VOTING_PERIOD + 1 + 120
    );
}

#[test]
fn config_proposal_rejects_out_of_bounds_values() {
    let (env, _token, contract) = configured_contract();
    let client = GovernanceContractClient::new(&env, &contract);
    let proposer = Address::generate(&env);
    let title = String::from_str(&env, "Bad rules");
    let description = String::from_str(&env, "Out of bounds");

    for (quorum, period) in [
        (Some(0), None),
        (Some(10_001), None),
        (None, Some(0)),
        (None, Some(59)),
        (None, Some(90 * 86_400 + 1)),
        (None, None),
    ] {
        assert_eq!(
            client
                .try_create_config_proposal(&proposer, &title, &description, &quorum, &period)
                .unwrap_err()
                .unwrap(),
            GovernanceError::InvalidInput
        );
    }

    // Boundary values are accepted.
    assert!(client
        .try_create_config_proposal(
            &proposer,
            &title,
            &description,
            &Some(10_000),
            &Some(90 * 86_400),
        )
        .is_ok());
}
