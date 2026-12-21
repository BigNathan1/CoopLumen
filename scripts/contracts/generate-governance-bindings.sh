#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WASM_PATH="$ROOT_DIR/target/wasm32v1-none/release/cooplumen_governance.wasm"
OUTPUT_DIR="$ROOT_DIR/backend/src/contracts/generated"
OUTPUT_FILE="$OUTPUT_DIR/governance.ts"
MODE="${1:-write}"

command -v stellar >/dev/null 2>&1 || {
  printf 'error: install the Stellar CLI before generating governance bindings\n' >&2
  exit 1
}
[[ -f "$WASM_PATH" ]] || {
  printf 'error: build the governance WASM first: %s\n' "$WASM_PATH" >&2
  exit 1
}

temp_root="$(mktemp -d)"
trap 'rm -rf "$temp_root"' EXIT
cli_output="$temp_root/cli-output"

stellar contract bindings typescript \
  --wasm "$WASM_PATH" \
  --output-dir "$cli_output" \
  --overwrite >/dev/null

extract() {
  node "$ROOT_DIR/scripts/contracts/extract-governance-bindings.mjs" \
    "$cli_output/src/index.ts" "$1"
}

case "$MODE" in
  write)
    mkdir -p "$OUTPUT_DIR"
    extract "$OUTPUT_FILE"
    ;;
  check)
    generated="$temp_root/governance.ts"
    extract "$generated"
    if ! diff --unified "$OUTPUT_FILE" "$generated"; then
      printf 'error: governance bindings are stale; run scripts/contracts/generate-governance-bindings.sh write\n' >&2
      exit 1
    fi
    printf 'Governance TypeScript bindings are up to date.\n'
    ;;
  *)
    printf 'Usage: %s [write|check]\n' "${BASH_SOURCE[0]}" >&2
    exit 2
    ;;
esac
