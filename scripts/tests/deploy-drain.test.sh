#!/usr/bin/env bash
# Hermetic unit tests for scripts/lib/deploy-drain.sh (GRIM-250).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=scripts/lib/deploy-drain.sh
source "$REPO_ROOT/scripts/lib/deploy-drain.sh"

pass=0
fail=0
check() {
  local label="$1"
  shift
  if "$@"; then
    echo "  PASS: $label"
    pass=$((pass + 1))
  else
    echo "  FAIL: $label" >&2
    fail=$((fail + 1))
  fi
}
check_fail() {
  local label="$1"
  shift
  if "$@" 2>/dev/null; then
    echo "  FAIL: $label (expected failure)" >&2
    fail=$((fail + 1))
  else
    echo "  PASS: $label"
    pass=$((pass + 1))
  fi
}

echo "deploy-drain adapter tests"
echo "=========================="

DRAIN_LIB="$REPO_ROOT/scripts/lib/deploy-drain.sh"
run_validate() {
  local env_args=("$@")
  env "${env_args[@]}" bash -c 'source "$1" && deploy_drain_validate_config' _ "$DRAIN_LIB"
}

check "default config (disabled) passes" run_validate -u GRIMNIR_DEPLOY_DRAIN
check "explicit 0 passes" run_validate GRIMNIR_DEPLOY_DRAIN=0
check "explicit 1 with defaults passes" run_validate GRIMNIR_DEPLOY_DRAIN=1
check_fail "invalid flag rejected" run_validate GRIMNIR_DEPLOY_DRAIN=yes
check_fail "timeout > 600000 rejected" run_validate GRIMNIR_DEPLOY_DRAIN=1 GRIMNIR_DEPLOY_DRAIN_TIMEOUT_MS=600001
check_fail "hold <= timeout rejected" run_validate GRIMNIR_DEPLOY_DRAIN=1 GRIMNIR_DEPLOY_DRAIN_TIMEOUT_MS=100000 GRIMNIR_DEPLOY_DRAIN_HOLD_MS=100000
check_fail "min_remaining < 15000 rejected" run_validate GRIMNIR_DEPLOY_DRAIN=1 GRIMNIR_DEPLOY_DRAIN_MIN_REMAINING_MS=1000
check_fail "non-numeric timing rejected" run_validate GRIMNIR_DEPLOY_DRAIN=1 GRIMNIR_DEPLOY_DRAIN_HOLD_MS=abc
check_fail "leading zero timing rejected" run_validate GRIMNIR_DEPLOY_DRAIN=1 GRIMNIR_DEPLOY_DRAIN_TIMEOUT_MS=0120000

out="$(printf '{"ready":true,"process_instance_id":"hugin-123"}' | deploy_drain_parse_ready)"
check "parse_ready extracts process_instance_id" test "$out" = "hugin-123"
check_fail "parse_ready rejects ready:false" bash -c 'printf "{\"ready\":false,\"process_instance_id\":\"x\"}" | source "$1" && deploy_drain_parse_ready' _ "$REPO_ROOT/scripts/lib/deploy-drain.sh"
check_fail "parse_ready rejects missing instance id" bash -c 'printf "{\"ready\":true}" | source "$1" && deploy_drain_parse_ready' _ "$REPO_ROOT/scripts/lib/deploy-drain.sh"

check "is_cap_spent detects state:open" bash -c 'printf "{\"state\":\"open\",\"busy\":true}" | (source "$1"; deploy_drain_is_cap_spent)' _ "$REPO_ROOT/scripts/lib/deploy-drain.sh"
check_fail "is_cap_spent rejects state:draining" bash -c 'printf "{\"state\":\"draining\",\"busy\":true}" | (source "$1"; deploy_drain_is_cap_spent)' _ "$REPO_ROOT/scripts/lib/deploy-drain.sh"

drain_cmd="$(deploy_drain_remote_command drain /home/example/repos/hugin 3032 120000 900000)"
check "drain command uses loopback /admin/maintenance/drain" grep -qF "http://127.0.0.1:3032/admin/maintenance/drain" <<<"$drain_cmd"
check "drain command passes auth header via stdin (-H @-)" grep -qF -- "-H @-" <<<"$drain_cmd"
check "drain command strips CR with tr -d, not parameter expansion" grep -qF "tr -d '\\r'" <<<"$drain_cmd"
check "drain command maps 409 to exit 9" grep -qF "409) exit 9" <<<"$drain_cmd"
check_fail "invalid action rejected" deploy_drain_remote_command nuke /home/example/repos/hugin 3032
check_fail "invalid port rejected" deploy_drain_remote_command drain /home/example/repos/hugin notaport

echo ""
echo "Results: $pass passed, $fail failed"
(( fail == 0 ))
