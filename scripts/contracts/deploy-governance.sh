#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NETWORK="${STELLAR_NETWORK:-testnet}"
SOURCE_ACCOUNT="${STELLAR_SOURCE_ACCOUNT:-}"
CONTRACT_ALIAS="${GOVERNANCE_CONTRACT_ALIAS:-cooplumen-governance}"
CONTRACT_ID="${GOVERNANCE_CONTRACT_ID:-}"
ADMIN_ADDRESS="${GOVERNANCE_ADMIN_ADDRESS:-}"
TOKEN_ADDRESS="${GOVERNANCE_TOKEN_ADDRESS:-}"
VOTING_PERIOD="${GOVERNANCE_VOTING_PERIOD:-}"
QUORUM_BPS="${GOVERNANCE_QUORUM_BPS:-}"
TOTAL_SUPPLY="${GOVERNANCE_TOTAL_SUPPLY:-}"
PROPOSAL_THRESHOLD="${GOVERNANCE_PROPOSAL_THRESHOLD:-0}"
DRY_RUN="${DRY_RUN:-false}"

fail() {
  printf 'error: %s\n' "$1" >&2
  exit 1
}

[[ "$NETWORK" == "testnet" ]] || fail "this script is restricted to Stellar testnet"
[[ "$SOURCE_ACCOUNT" =~ ^[A-Za-z0-9._-]+$ ]] || fail "set STELLAR_SOURCE_ACCOUNT to a Stellar CLI key alias"
[[ "$ADMIN_ADDRESS" =~ ^G[A-Z2-7]{55}$ ]] || fail "set GOVERNANCE_ADMIN_ADDRESS to a valid Stellar account address"
[[ "$TOKEN_ADDRESS" =~ ^[CG][A-Z2-7]{55}$ ]] || fail "set GOVERNANCE_TOKEN_ADDRESS to a valid Stellar account or contract address"
[[ "$VOTING_PERIOD" =~ ^[1-9][0-9]*$ ]] || fail "set GOVERNANCE_VOTING_PERIOD to a positive integer in seconds"
[[ "$QUORUM_BPS" =~ ^(0|[1-9][0-9]{0,3}|10000)$ ]] || fail "set GOVERNANCE_QUORUM_BPS to an integer from 0 to 10000"
[[ "$TOTAL_SUPPLY" =~ ^[1-9][0-9]*$ ]] || fail "set GOVERNANCE_TOTAL_SUPPLY to a positive integer"
[[ "$PROPOSAL_THRESHOLD" =~ ^(0|[1-9][0-9]*)$ ]] || fail "set GOVERNANCE_PROPOSAL_THRESHOLD to a non-negative integer (0 disables the threshold)"
[[ "$CONTRACT_ALIAS" =~ ^[A-Za-z0-9._-]+$ ]] || fail "GOVERNANCE_CONTRACT_ALIAS contains unsupported characters"

RAW_WASM="$ROOT_DIR/target/wasm32v1-none/release/cooplumen_governance.wasm"
OPTIMIZED_WASM="$ROOT_DIR/target/wasm32v1-none/release/cooplumen_governance.optimized.wasm"

if [[ "$DRY_RUN" == "true" ]]; then
  printf 'DRY RUN: no files are built and no Stellar transaction is submitted.\n'
  printf 'Network: %s\n' "$NETWORK"
  printf 'Source alias: %s\n' "$SOURCE_ACCOUNT"
  printf 'Contract alias: %s\n' "$CONTRACT_ALIAS"
  printf 'Would build and optimize: %s\n' "$OPTIMIZED_WASM"
  if [[ -n "$CONTRACT_ID" ]]; then
    printf 'Would reuse the supplied contract ID.\n'
  else
    printf 'Would reuse the existing alias or deploy a new contract if it is absent.\n'
  fi
  printf 'Would initialize only if get_config confirms the contract is uninitialized.\n'
  exit 0
fi

command -v cargo >/dev/null 2>&1 || fail "cargo is required"
command -v wasm-opt >/dev/null 2>&1 || fail "wasm-opt (Binaryen) is required"
command -v stellar >/dev/null 2>&1 || fail "the Stellar CLI is required"

cd "$ROOT_DIR" || fail "cannot enter the repository root"
cargo build --locked --package cooplumen-governance --target wasm32v1-none --release
wasm-opt -Oz "$RAW_WASM" --output "$OPTIMIZED_WASM"

if [[ -z "$CONTRACT_ID" ]]; then
  if CONTRACT_ID="$(stellar contract alias show "$CONTRACT_ALIAS" --network "$NETWORK" 2>/dev/null)"; then
    printf 'Reusing contract alias %s.\n' "$CONTRACT_ALIAS"
  else
    CONTRACT_ID="$(stellar contract deploy \
      --wasm "$OPTIMIZED_WASM" \
      --source-account "$SOURCE_ACCOUNT" \
      --network "$NETWORK" \
      --alias "$CONTRACT_ALIAS")"
  fi
fi

[[ "$CONTRACT_ID" =~ ^C[A-Z2-7]{55}$ ]] || fail "Stellar returned an invalid contract ID"
printf 'Governance contract ID: %s\n' "$CONTRACT_ID"

if stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source-account "$SOURCE_ACCOUNT" \
  --network "$NETWORK" \
  -- get_config >/dev/null 2>&1; then
  printf 'Contract is already initialized; no state change was submitted.\n'
  exit 0
fi

stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source-account "$SOURCE_ACCOUNT" \
  --network "$NETWORK" \
  -- initialize \
  --admin "$ADMIN_ADDRESS" \
  --governance_token "$TOKEN_ADDRESS" \
  --voting_period "$VOTING_PERIOD" \
  --quorum_bps "$QUORUM_BPS" \
  --total_supply "$TOTAL_SUPPLY" \
  --proposal_threshold "$PROPOSAL_THRESHOLD"

printf 'Initialized governance contract %s on testnet.\n' "$CONTRACT_ID"
