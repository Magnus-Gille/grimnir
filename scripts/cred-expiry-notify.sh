#!/usr/bin/env bash
# cred-expiry-notify.sh — scheduled credential-expiry check (GRIM-249).
#
# Runs scripts/cred-status.py against the private registry and sends ONE Telegram
# alert when something is expired, expiring, flagged or the registry is invalid.
# Silent (exit 0) when everything is fine. The alert carries credential ids, state
# and days only — never values (the registry holds none). Rotates nothing.
#
# Usage: CRED_REGISTRY=/abs/registry.json cred-expiry-notify.sh [--warn-days N] [--dry-run]
# Exit: 0 ok or alerted, 2 usage/registry missing (missing registry is also alerted).
# The alert is printed to stdout too: notify is best-effort and cannot confirm delivery.
# Known gap: no dedup, so a persistent problem alerts daily.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib/notify.sh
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
if [[ -z "${CRED_REGISTRY:-}" || ! -f "$CRED_REGISTRY" ]]; then
  echo "CRED_REGISTRY must point at the private registry file" >&2
  [[ "$DRY" == 1 ]] || notify_telegram "Grimnir: credential expiry check cannot find its registry (CRED_REGISTRY unset or missing). Pull grimnir-ops or fix the unit."
  exit 2
fi

out="$(python3 -I "$ROOT/scripts/cred-status.py" --registry "$CRED_REGISTRY" --warn-days "$WARN_DAYS" 2>"${TMPDIR:-/tmp}/cred-err.$$")"
rc=$?
# Diagnostics are index-only and value-free by design; keep them for the journal.
[[ -s "${TMPDIR:-/tmp}/cred-err.$$" ]] && cat "${TMPDIR:-/tmp}/cred-err.$$" >&2
rm -f "${TMPDIR:-/tmp}/cred-err.$$"
case "$rc" in
  0) echo "credentials ok"; exit 0 ;;
  1) # keep header + non-ok rows
     body="$(printf '%s\n' "$out" | awk 'NR==1 || ($2!="ok" && $2!="PLANNED")')"
     msg="Grimnir: credentials need attention (warn ${WARN_DAYS}d)"$'\n'"$body" ;;
  *) msg="Grimnir: credential registry unreadable or invalid (cred-status exit $rc). Run scripts/cred-status.py --validate-only." ;;
esac
printf '%s\n' "$msg"   # local record (journal); notify is best-effort and cannot confirm delivery
[[ "$DRY" == 1 ]] || notify_telegram "$msg"
exit 0
