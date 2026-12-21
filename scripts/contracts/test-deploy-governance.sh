#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT_DIR/scripts/contracts/deploy-governance.sh"

output="$(env \
  DRY_RUN=true \
  STELLAR_NETWORK=testnet \
  STELLAR_SOURCE_ACCOUNT=wave-testnet-deployer \
  GOVERNANCE_ADMIN_ADDRESS="G$(printf 'A%.0s' {1..55})" \
  GOVERNANCE_TOKEN_ADDRESS="C$(printf 'A%.0s' {1..55})" \
  GOVERNANCE_VOTING_PERIOD=86400 \
  GOVERNANCE_QUORUM_BPS=5000 \
  GOVERNANCE_TOTAL_SUPPLY=1000000000 \
  bash "$SCRIPT")"

grep -q 'DRY RUN: no files are built and no Stellar transaction is submitted.' <<<"$output"
grep -q 'Would reuse the existing alias or deploy a new contract if it is absent.' <<<"$output"
grep -q 'Would initialize only if get_config confirms the contract is uninitialized.' <<<"$output"

if env \
  DRY_RUN=true \
  STELLAR_NETWORK=mainnet \
  STELLAR_SOURCE_ACCOUNT=wave-testnet-deployer \
  GOVERNANCE_ADMIN_ADDRESS="G$(printf 'A%.0s' {1..55})" \
  GOVERNANCE_TOKEN_ADDRESS="C$(printf 'A%.0s' {1..55})" \
  GOVERNANCE_VOTING_PERIOD=86400 \
  GOVERNANCE_QUORUM_BPS=5000 \
  GOVERNANCE_TOTAL_SUPPLY=1000000000 \
  bash "$SCRIPT" >/dev/null 2>&1; then
  printf 'expected the script to reject non-testnet deployment\n' >&2
  exit 1
fi

printf 'Deployment script dry-run and mainnet refusal tests passed.\n'
