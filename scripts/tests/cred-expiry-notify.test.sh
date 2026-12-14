#!/usr/bin/env bash
# Hermetic tests for scripts/cred-expiry-notify.sh (GRIM-249). Notify lib is stubbed.
# shellcheck disable=SC2015
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
PASS=0; FAIL=0
ok() { echo "  PASS: $1"; PASS=$((PASS+1)); }
bad() { echo "  FAIL: $1"; FAIL=$((FAIL+1)); }
cat >"$TMP/notify.sh" <<'EOS'
notify_telegram() { printf '%s\n' "$1" >>"$NOTIFY_LOG"; }
EOS
export CRED_NOTIFY_LIB="$TMP/notify.sh" NOTIFY_LOG="$TMP/sent"
mk() { printf '{"schema_version":"v1","credentials":[{"id":"a","issuer":"x","consumers":["c"],"rotate_runbook":"r","verify":"v","reversal":"z"%s}]}' "$1" >"$TMP/r.json"; }
run() { : >"$TMP/sent"; CRED_REGISTRY="$TMP/r.json" bash "$ROOT/scripts/cred-expiry-notify.sh" "$@" >"$TMP/out" 2>"$TMP/err"; echo $?; }

mk ',"expires_at":"2099-01-01"'
[[ "$(run)" == 0 && ! -s "$TMP/sent" ]] && ok "healthy: silent, exit 0" || bad "healthy: silent, exit 0"
mk ',"expires_at":"2000-01-01"'
[[ "$(run)" == 0 ]] && grep -q "need attention" "$TMP/sent" && grep -q "EXPIRED" "$TMP/sent" && ok "expired: alert with state" || bad "expired: alert with state"
[[ "$(grep -c 'need attention' "$TMP/sent")" == 1 ]] && ok "exactly one alert" || bad "exactly one alert"
printf '{bad' >"$TMP/r.json"
[[ "$(run)" == 0 ]] && grep -q "unreadable or invalid" "$TMP/sent" && ok "invalid registry alerts" || bad "invalid registry alerts"
mk ',"expires_at":"2000-01-01"'
[[ "$(run --dry-run)" == 0 && ! -s "$TMP/sent" ]] && grep -q EXPIRED "$TMP/out" && ok "dry-run prints, sends nothing" || bad "dry-run prints, sends nothing"
[[ "$(CRED_REGISTRY=/nonexistent bash "$ROOT/scripts/cred-expiry-notify.sh" 2>/dev/null; echo $?)" == 2 ]] && ok "missing registry exit 2" || bad "missing registry exit 2"
[[ "$(run --warn-days x)" == 2 ]] && ok "bad --warn-days exit 2" || bad "bad --warn-days exit 2"
[[ "$(CRED_REGISTRY="$TMP/r.json" timeout 5 bash "$ROOT/scripts/cred-expiry-notify.sh" --warn-days 2>/dev/null; echo $?)" == 2 ]] && ok "trailing --warn-days does not hang" || bad "trailing --warn-days does not hang"
: >"$TMP/sent"; CRED_REGISTRY=/nonexistent bash "$ROOT/scripts/cred-expiry-notify.sh" >/dev/null 2>&1
grep -q "cannot find its registry" "$TMP/sent" && ok "missing registry alerts" || bad "missing registry alerts"
echo "passed=$PASS failed=$FAIL"; [[ $FAIL -eq 0 ]]
