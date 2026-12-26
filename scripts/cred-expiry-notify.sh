#!/usr/bin/env bash
# cred-expiry-notify.sh — scheduled credential-expiry check (GRIM-249).
#
# Runs scripts/cred-status.py against the private registry and sends ONE Telegram
# alert when something is expired, expiring, flagged or the registry is invalid.
# Deduplicates alerts with the same logical key (stable id+state set, ignoring
# changing day counts) for at least CRED_ALERT_REPEAT_SECONDS (default 7 days),
# and clears dedup state as soon as everything returns to ok.
# Silent (exit 0) when everything is fine. The alert carries credential ids, state
# and days only — never values (the registry holds none). Rotates nothing.
#
# Usage: CRED_REGISTRY=/abs/registry.json cred-expiry-notify.sh [--warn-days N] [--dry-run]
# Exit: 0 ok or alerted/suppressed, 2 usage/registry missing (missing registry is also alerted).
# The alert is printed to stdout too: notify is best-effort and cannot confirm delivery.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1090,SC1091
source "${CRED_NOTIFY_LIB:-$ROOT/scripts/lib/notify.sh}"

WARN_DAYS=30
DRY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --warn-days) [[ $# -ge 2 ]] || { echo "--warn-days needs a value" >&2; exit 2; }; WARN_DAYS="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) echo "usage: $0 [--warn-days N] [--dry-run]" >&2; exit 2 ;;
  esac
done
[[ "$WARN_DAYS" =~ ^[0-9]+$ ]] || { echo "--warn-days must be an integer" >&2; exit 2; }

REPEAT_SECONDS="${CRED_ALERT_REPEAT_SECONDS:-604800}"
[[ "$REPEAT_SECONDS" =~ ^[0-9]+$ ]] || { echo "CRED_ALERT_REPEAT_SECONDS must be an integer" >&2; exit 2; }
STATE_DIR="${CRED_DEDUP_STATE_DIR:-${STATE_DIRECTORY:-${XDG_STATE_HOME:-${HOME:-/tmp}/.local/state}/grimnir-cred-expiry}}"
STATE_FILE="$STATE_DIR/last-alert.state"

send_alert_dedup() {
  local msg="$1"
  local dedup_key="${2:-$1}"
  printf '%s\n' "$msg"   # local record (journal); notify is best-effort and cannot confirm delivery
  [[ "$DRY" == 1 ]] && return 0

  local hash now prev_hash="" prev_ts=0
  hash="$(printf '%s' "$dedup_key" | sha256sum | awk '{print $1}')"
  now="$(date +%s)"
  if [[ -f "$STATE_FILE" ]]; then
    read -r prev_hash prev_ts < "$STATE_FILE" || true
  fi
  if [[ -n "$prev_hash" && "$prev_hash" == "$hash" && "$prev_ts" =~ ^[0-9]+$ ]]; then
    if (( now >= 10#$prev_ts && now - 10#$prev_ts < 10#$REPEAT_SECONDS )); then
      echo "alert suppressed (duplicate within ${REPEAT_SECONDS}s)"
      return 0
    fi
  fi

  if ! notify_telegram "$msg"; then
    echo "warning: notify_telegram failed; not recording dedup state" >&2
    return 0
  fi
  if mkdir -p "$STATE_DIR"; then
    if ! printf '%s %s\n' "$hash" "$now" > "$STATE_FILE.tmp" || ! mv "$STATE_FILE.tmp" "$STATE_FILE"; then
      rm -f "$STATE_FILE.tmp"
      echo "warning: failed to persist dedup state in $STATE_DIR" >&2
    fi
  else
    echo "warning: cannot create dedup state dir $STATE_DIR; dedup disabled" >&2
  fi
}

if [[ -z "${CRED_REGISTRY:-}" || ! -f "$CRED_REGISTRY" ]]; then
  echo "CRED_REGISTRY must point at the private registry file" >&2
  send_alert_dedup "Grimnir: credential expiry check cannot find its registry (CRED_REGISTRY unset or missing). Pull grimnir-ops or fix the unit." "missing-registry" >&2
  exit 2
fi

err_file="$(mktemp "${TMPDIR:-/tmp}/cred-err.XXXXXX")"
out="$(python3 -I "$ROOT/scripts/cred-status.py" --registry "$CRED_REGISTRY" --warn-days "$WARN_DAYS" 2>"$err_file")"
rc=$?
# Diagnostics are index-only and value-free by design; keep them for the journal.
[[ -s "$err_file" ]] && cat "$err_file" >&2
rm -f "$err_file"
dedup_key=""
case "$rc" in
  0)
    [[ "$DRY" == 1 ]] || rm -f "$STATE_FILE"
    echo "credentials ok"
    exit 0 ;;
  1) # keep header + non-ok rows; dedup key uses only sorted id+state (days change daily)
     body="$(printf '%s\n' "$out" | awk 'NR==1 || ($2!="ok" && $2!="PLANNED")')"
     dedup_key="status:$(printf '%s\n' "$out" | awk 'NR>1 && $2!="ok" && $2!="PLANNED" {print $1, $2}' | LC_ALL=C sort)"
     msg="Grimnir: credentials need attention (warn ${WARN_DAYS}d)"$'\n'"$body" ;;
  *)
     dedup_key="invalid:$rc"
     msg="Grimnir: credential registry unreadable or invalid (cred-status exit $rc). Run scripts/cred-status.py --validate-only." ;;
esac
send_alert_dedup "$msg" "$dedup_key"
exit 0
