/**
 * GENERATED FILE - DO NOT EDIT.
 *
 * Produced from the governance contract WASM by
 * scripts/contracts/generate-governance-bindings.sh. The Stellar CLI's full
 * TypeScript package targets the SDK bundled with the CLI, which is newer than
 * this backend's pinned @stellar/stellar-sdk, so this module keeps only the
 * SDK-free ABI types and function signatures the backend can compile against.
 */

export type u32 = number;
export type i32 = number;
export type u64 = bigint;
export type i64 = bigint;
export type u128 = bigint;
export type i128 = bigint;
export type u256 = bigint;
export type i256 = bigint;
export type Option<T> = T | null;
export type Timepoint = bigint;
export type Duration = bigint;
export type Result<T, E = unknown> = { unwrap(): T } | { unwrapErr(): E };

export interface Vote {
  choice: VoteChoice;
  voter: string;
  weight: i128;
}

export interface Config {
  admin: string;
  governance_token: string;
  /**
 * Minimum token balance (including direct delegations) required to create a proposal.
 */
proposal_threshold: i128;
  quorum_bps: u32;
  /**
 * Total supply of the governance token, used as the quorum denominator.
 * The standard token interface has no `total_supply` accessor, so this
 * is supplied at initialization time and trusted from there.
 */
total_supply: i128;
  voting_period: u64;
}

export type DataKey = {tag: "Config", values: void} | {tag: "Proposal", values: readonly [u64]} | {tag: "Vote", values: readonly [u64, string]} | {tag: "VoteUsed", values: readonly [u64, string]} | {tag: "Delegation", values: readonly [string]} | {tag: "Delegators", values: readonly [string]} | {tag: "MaxDelegators", values: void} | {tag: "ProposalCount", values: void} | {tag: "GovernanceRole", values: readonly [string, GovernanceRole]} | {tag: "AdminHistorySeq", values: void} | {tag: "AdminTransferHistory", values: void} | {tag: "PendingAdminTransfer", values: void} | {tag: "PauseHistorySeq", values: void} | {tag: "PauseHistory", values: void} | {tag: "PauseScope", values: readonly [string]} | {tag: "PendingUpgrades", values: void} | {tag: "PendingUpgradeHashes", values: void} | {tag: "UpgradeApprovals", values: readonly [string]} | {tag: "ConfigChange", values: readonly [u64]} | {tag: "ProposalQuorum", values: readonly [u64]};

export interface Proposal {
  actions: Array<string>;
  created_at: u64;
  description: string;
  proposal_id: u64;
  proposer: string;
  status: ProposalStatus;
  title: string;
  votes_against: i128;
  votes_for: i128;
  voting_ends_at: u64;
}

export type VoteChoice = {tag: "For", values: void} | {tag: "Against", values: void};

export interface ConfigChange {
  new_quorum_bps: Option<u32>;
  new_voting_period: Option<u64>;
}

export type GovernanceRole = {tag: "Pause", values: void} | {tag: "Schema", values: void} | {tag: "Issuer", values: void} | {tag: "Revocation", values: void} | {tag: "Upgrade", values: void} | {tag: "Recovery", values: void};

export type ProposalStatus = {tag: "Active", values: void} | {tag: "Passed", values: void} | {tag: "Rejected", values: void} | {tag: "Executed", values: void} | {tag: "Cancelled", values: void};

export const GovernanceError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"InvalidInput"},
  4: {message:"ProposalNotFound"},
  5: {message:"ProposalNotActive"},
  6: {message:"VotingPeriodEnded"},
  7: {message:"AlreadyVoted"},
  8: {message:"NoVotingPower"},
  9: {message:"Overflow"},
  /**
   * The proposal did not reach the minimum quorum threshold.
   */
  10: {message:"InsufficientQuorum"},
  /**
   * The proposal is not in `Passed` status and cannot be executed.
   */
  11: {message:"ProposalExecutionFailed"},
  /**
   * An account cannot delegate voting power to itself.
   */
  12: {message:"CannotDelegateToSelf"},
  /**
   * Delegation is limited to one hop to prevent cycles and ambiguous power.
   */
  13: {message:"InvalidDelegation"},
  /**
   * The voter delegated their power and must revoke before voting directly.
   */
  14: {message:"VotingPowerDelegated"},
  /**
   * The account has no active delegation to revoke.
   */
  15: {message:"NoDelegation"},
  /**
   * The account does not hold the governance role the operation requires.
   */
  16: {message:"Unauthorized"},
  /**
   * The account already holds the governance role.
   */
  17: {message:"RoleAlreadyAssigned"},
  /**
   * The account does not hold the governance role that was to be revoked.
   */
  18: {message:"RoleNotAssigned"},
  /**
   * No admin transfer is pending.
   */
  19: {message:"AdminTransferNotFound"},
  /**
   * An admin transfer is already pending.
   */
  20: {message:"AdminTransferPending"},
  /**
   * The pending admin transfer expired before it was accepted.
   */
  21: {message:"AdminTransferExpired"},
  /**
   * The referenced pending upgrade does not exist.
   */
  22: {message:"UpgradeNotFound"},
  /**
   * The account already approved this pending upgrade.
   */
  23: {message:"UpgradeAlreadyApproved"},
  /**
   * The pending upgrade expired before it was approved.
   */
  24: {message:"UpgradeExpired"},
  /**
   * The operation is blocked by an active scoped pause.
   */
  25: {message:"ProtocolPaused"},
  /**
   * A pending upgrade already exists for this proposal id.
   */
  26: {message:"UpgradeAlreadyPending"},
  /**
   * Proposer's voting power (including direct delegations) is below `proposal_threshold`.
   */
  27: {message:"BelowProposalThreshold"},
  /**
   * Delegatee has reached the maximum number of delegators allowed.
   */
  28: {message:"TooManyDelegators"},
  /**
   * A proposal with votes cast can no longer be cancelled.
   */
  29: {message:"ProposalHasVotes"}
}

export interface AdminTransferRecord {
  /**
 * The account that performed the terminal transition. For an expiry this
 * is the outgoing admin whose transfer lapsed.
 */
actor: string;
  /**
 * Ledger sequence the transition was recorded in.
 */
ledger_sequence: u32;
  /**
 * The admin in control before the transition.
 */
old_admin: string;
  /**
 * The account that was proposed to take over.
 */
proposed_admin: string;
  /**
 * Monotonic sequence number of the record.
 */
sequence: u64;
  /**
 * Why the transfer ended: `Accepted`, `Cancelled`, or `Expired`.
 */
terminal_reason: string;
  /**
 * Ledger timestamp of the transition.
 */
timestamp: u64;
}

export interface GovernanceAnalytics {
  active_proposals: u64;
  /**
 * Average participation across finalized proposals, in basis points.
 */
average_quorum_bps: u32;
  cancelled_proposals: u64;
  executed_proposals: u64;
  finalized_proposals: u64;
  passed_proposals: u64;
  /**
 * Passed and executed proposals divided by finalized proposals, in basis points.
 */
proposal_pass_rate_bps: u32;
  rejected_proposals: u64;
  total_proposals: u64;
  total_voting_power_cast: i128;
  /**
 * Average participation across every proposal, in basis points.
 */
voter_turnout_bps: u32;
}

export interface PendingAdminTransfer {
  /**
 * Ledger timestamp after which the transfer can no longer be accepted.
 */
expires_at: u64;
  /**
 * The account proposed to take over as admin.
 */
proposed_admin: string;
}

export interface PauseTransitionRecord {
  /**
 * The account that performed the transition.
 */
actor: string;
  /**
 * Optional commitment to the incident that triggered the pause.
 */
incident_commitment: Option<string>;
  /**
 * Whether the scope is paused after the transition.
 */
is_paused: boolean;
  /**
 * Ledger sequence the transition was recorded in.
 */
ledger_sequence: u32;
  /**
 * The scope whose state changed.
 */
scope: string;
  /**
 * Monotonic sequence number of the record.
 */
sequence: u64;
  /**
 * Ledger timestamp of the transition.
 */
timestamp: u64;
}

export interface PendingUpgradeApproval {
  /**
 * Number of distinct accounts that approved the upgrade.
 */
approval_count: u32;
  /**
 * Ledger timestamp after which the upgrade can no longer be approved.
 */
expires_at: u64;
  /**
 * Identifier of the upgrade proposal.
 */
proposal_id: string;
  /**
 * Hash of the build the upgrade points at.
 */
target_hash: string;
  /**
 * Version label of the build.
 */
version: string;
}

/** Every public governance contract function with its ABI argument and return types. */
export interface GovernanceContractFunctions {
  delegate: (args: { delegator: string; delegatee: string }) => Result<void>;
  get_vote: (args: { proposal_id: u64; voter: string }) => Result<Vote>;
  has_role: (args: { account: string; role: GovernanceRole }) => boolean;
  cast_vote: (args: { proposal_id: u64; choice: VoteChoice; voter: string }) => Result<void>;
  is_paused: (args: { scope: string }) => boolean;
  get_config: (args: Record<string, never>) => Result<Config>;
  grant_role: (args: { actor: string; account: string; role: GovernanceRole }) => Result<void>;
  initialize: (args: { admin: string; governance_token: string; voting_period: u64; quorum_bps: u32; total_supply: i128; proposal_threshold: i128 }) => Result<void>;
  undelegate: (args: { delegator: string }) => Result<void>;
  revoke_role: (args: { actor: string; account: string; role: GovernanceRole }) => Result<void>;
  get_proposal: (args: { proposal_id: u64 }) => Result<Proposal>;
  execute_pause: (args: { actor: string; scope: string; incident_commitment: Option<string> }) => Result<u64>;
  get_analytics: (args: Record<string, never>) => Result<GovernanceAnalytics>;
  recover_admin: (args: { actor: string; new_admin: string }) => Result<void>;
  get_delegation: (args: { delegator: string }) => Option<string>;
  get_delegators: (args: { delegatee: string }) => Array<string>;
  approve_upgrade: (args: { actor: string; proposal_id: string }) => Result<u32>;
  cancel_proposal: (args: { proposal_id: u64; proposer: string }) => Result<void>;
  create_proposal: (args: { proposer: string; title: string; description: string; actions: Array<string> }) => Result<u64>;
  execute_unpause: (args: { actor: string; scope: string }) => Result<u64>;
  propose_upgrade: (args: { actor: string; proposal_id: string; target_hash: string; version: string; ttl: u64 }) => Result<void>;
  execute_proposal: (args: { proposal_id: u64; executor: string }) => Result<void>;
  finalize_proposal: (args: { proposal_id: u64 }) => Result<ProposalStatus>;
  get_config_change: (args: { proposal_id: u64 }) => Option<ConfigChange>;
  get_pause_history: (args: { scope: Option<string>; start_after: Option<u64>; limit: Option<u32> }) => Array<PauseTransitionRecord>;
  get_max_delegators: (args: Record<string, never>) => u32;
  set_max_delegators: (args: { actor: string; max_delegators: u32 }) => Result<void>;
  get_pending_upgrade: (args: { proposal_id: string }) => Option<PendingUpgradeApproval>;
  get_proposal_quorum: (args: { proposal_id: u64 }) => Result<u32>;
  get_pending_upgrades: (args: { start_after: Option<string>; limit: Option<u32> }) => Array<PendingUpgradeApproval>;
  accept_admin_transfer: (args: { actor: string }) => Result<void>;
  cancel_admin_transfer: (args: { actor: string }) => Result<void>;
  create_config_proposal: (args: { proposer: string; title: string; description: string; new_quorum_bps: Option<u32>; new_voting_period: Option<u64> }) => Result<u64>;
  propose_admin_transfer: (args: { actor: string; proposed_admin: string }) => Result<void>;
  sweep_expired_upgrades: (args: Record<string, never>) => Result<u32>;
  get_admin_transfer_history: (args: { start_after: Option<u64>; limit: Option<u32> }) => Array<AdminTransferRecord>;
  get_pending_upgrade_by_hash: (args: { target_hash: string }) => Option<PendingUpgradeApproval>;
  sweep_expired_admin_transfer: (args: Record<string, never>) => Result<boolean>;
}
