//! Property tests for vote tallying and delegation.
//!
//! Random holders, balances, delegation attempts and vote sequences are
//! replayed against both the contract and a small reference model of the
//! rules. Invariants asserted on every case:
//!
//! - tallies equal the sum of counted weights in the model;
//! - no account's balance is counted twice (total counted weight never
//!   exceeds the sum of all balances, and the model marks each represented
//!   account used exactly once);
//! - the quorum/execution decision matches the model: a proposal executes
//!   iff it passed (`for > against`) and participation reaches the quorum
//!   snapshot taken at creation.

use cooplumen_governance::{
    GovernanceContract, GovernanceContractClient, ProposalStatus, VoteChoice,
};
use proptest::prelude::*;
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{vec, Address, Env, String};

const START_TIME: u64 = 1_000_000;
const VOTING_PERIOD: u64 = 60;
const QUORUM_BPS: u32 = 5_000;

#[derive(Debug, Clone)]
struct Scenario {
    balances: Vec<i128>,
    /// (delegator, delegatee) index pairs, attempted in order.
    delegations: Vec<(usize, usize)>,
    /// (voter index, votes_for) attempts, in order. Repeats are allowed and
    /// must be rejected by the double-vote guard.
    votes: Vec<(usize, bool)>,
}

fn scenario() -> impl Strategy<Value = Scenario> {
    (1usize..=6).prop_flat_map(|holders| {
        (
            prop::collection::vec(0i128..=1_000, holders),
            prop::collection::vec((0..holders, 0..holders), 0..=holders),
            prop::collection::vec((0..holders, any::<bool>()), 0..=2 * holders),
        )
            .prop_map(|(balances, delegations, votes)| Scenario {
                balances,
                delegations,
                votes,
            })
    })
}

/// Reference model of the contract's delegation and tally rules.
struct Model {
    balances: Vec<i128>,
    /// delegator -> delegatee
    delegation: Vec<Option<usize>>,
    used: Vec<bool>,
    /// voter -> (votes_for, weight) of the ballot they cast themselves
    ballots: Vec<Option<(bool, i128)>>,
    votes_for: i128,
    votes_against: i128,
}

impl Model {
    fn new(balances: Vec<i128>) -> Self {
        let n = balances.len();
        Self {
            balances,
            delegation: std::vec![None; n],
            used: std::vec![false; n],
            ballots: std::vec![None; n],
            votes_for: 0,
            votes_against: 0,
        }
    }

    fn delegators_of(&self, delegatee: usize) -> Vec<usize> {
        (0..self.balances.len())
            .filter(|&i| self.delegation[i] == Some(delegatee))
            .collect()
    }

    /// Mirrors `delegate`: no self-delegation, delegator must hold power,
    /// one hop only (delegator represents nobody, delegatee has not
    /// delegated onward). Returns whether the contract should accept.
    fn delegate(&mut self, delegator: usize, delegatee: usize) -> bool {
        if delegator == delegatee || self.balances[delegator] <= 0 {
            return false;
        }
        if !self.delegators_of(delegator).is_empty() || self.delegation[delegatee].is_some() {
            return false;
        }
        self.delegation[delegator] = Some(delegatee);
        true
    }

    /// Mirrors `cast_vote`. Returns whether the contract should accept.
    /// A voter may change their own ballot to the other choice during the
    /// voting period; the original weight moves across, and repeating the
    /// same choice is rejected.
    fn cast_vote(&mut self, voter: usize, votes_for: bool) -> bool {
        if self.delegation[voter].is_some() {
            return false;
        }
        if let Some((previous, weight)) = self.ballots[voter] {
            if previous == votes_for {
                return false;
            }
            if previous {
                self.votes_for -= weight;
                self.votes_against += weight;
            } else {
                self.votes_against -= weight;
                self.votes_for += weight;
            }
            self.ballots[voter] = Some((votes_for, weight));
            return true;
        }
        let mut represented = std::vec![voter];
        represented.extend(self.delegators_of(voter));
        if represented.iter().any(|&i| self.used[i]) {
            return false;
        }
        let weight: i128 = represented.iter().map(|&i| self.balances[i]).sum();
        if weight <= 0 {
            return false;
        }
        for &i in &represented {
            self.used[i] = true;
        }
        self.ballots[voter] = Some((votes_for, weight));
        if votes_for {
            self.votes_for += weight;
        } else {
            self.votes_against += weight;
        }
        true
    }
}

proptest! {
    // Bounded so the contract test job stays well within its time budget:
    // each case registers a fresh contract and token.
    #![proptest_config(ProptestConfig::with_cases(48))]

    #[test]
    fn tallies_and_quorum_match_reference_model(scenario in scenario()) {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START_TIME);

        let admin = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let token = env.register_stellar_asset_contract_v2(token_admin).address();
        let contract = env.register(GovernanceContract, ());
        let client = GovernanceContractClient::new(&env, &contract);

        let total_supply: i128 = scenario.balances.iter().sum::<i128>().max(1);
        client.initialize(&admin, &token, &VOTING_PERIOD, &QUORUM_BPS, &total_supply, &0);

        let holders: Vec<Address> = scenario
            .balances
            .iter()
            .map(|_| Address::generate(&env))
            .collect();
        let asset = StellarAssetClient::new(&env, &token);
        for (holder, balance) in holders.iter().zip(&scenario.balances) {
            if *balance > 0 {
                asset.mint(holder, balance);
            }
        }

        let mut model = Model::new(scenario.balances.clone());

        for &(delegator, delegatee) in &scenario.delegations {
            let expected = model.delegate(delegator, delegatee);
            let accepted = client
                .try_delegate(&holders[delegator], &holders[delegatee])
                .is_ok();
            prop_assert_eq!(accepted, expected, "delegation {} -> {}", delegator, delegatee);
        }

        let proposer = Address::generate(&env);
        let proposal_id = client.create_proposal(
            &proposer,
            &String::from_str(&env, "Property proposal"),
            &String::from_str(&env, "Random tally check"),
            &vec![&env, String::from_str(&env, "action:noop")],
        );

        for &(voter, votes_for) in &scenario.votes {
            let expected = model.cast_vote(voter, votes_for);
            let choice = if votes_for { VoteChoice::For } else { VoteChoice::Against };
            let accepted = client
                .try_cast_vote(&proposal_id, &choice, &holders[voter])
                .is_ok();
            prop_assert_eq!(accepted, expected, "vote by {}", voter);
        }

        let proposal = client.get_proposal(&proposal_id);
        prop_assert_eq!(proposal.votes_for, model.votes_for);
        prop_assert_eq!(proposal.votes_against, model.votes_against);
        // No account counted twice: counted weight cannot exceed all balances.
        prop_assert!(
            proposal.votes_for + proposal.votes_against
                <= scenario.balances.iter().sum::<i128>()
        );

        // Quorum decision matches the model.
        env.ledger().set_timestamp(START_TIME + VOTING_PERIOD + 1);
        let status = client.finalize_proposal(&proposal_id);
        let passed = model.votes_for > model.votes_against;
        prop_assert_eq!(
            status,
            if passed { ProposalStatus::Passed } else { ProposalStatus::Rejected }
        );
        let participation = model.votes_for + model.votes_against;
        let required = total_supply * i128::from(QUORUM_BPS) / 10_000;
        let executor = Address::generate(&env);
        let executed = client.try_execute_proposal(&proposal_id, &executor).is_ok();
        prop_assert_eq!(executed, passed && participation >= required);
    }
}
