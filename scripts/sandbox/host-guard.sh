#!/usr/bin/env bash
# Complementary macOS host pre-command guard (ADR-010, GRIM-270).
# Blocks destructive macOS Keychain commands and direct mutations to login.keychain-db
# for non-sandboxed host sessions.
#
# Usage:
#   scripts/sandbox/host-guard.sh "<command string>"
#   (exit 0 = allowed, exit 126 = blocked)

set -euo pipefail

cmd="${1:-}"
if [[ -z "$cmd" ]]; then
  exit 0
fi

# Normalize whitespace for pattern matching
norm="$(printf '%s' "$cmd" | tr '\n\r\t' '   ')"

# 1. Block destructive macOS `security` subcommands (delete-keychain, delete-*-password, create/default-keychain overrides)
if grep -Eiq '(^|[;&|[:space:]])security[[:space:]]+(delete-keychain|delete-generic-password|delete-internet-password|delete-identity|delete-certificate|lock-keychain|set-keychain-settings|default-keychain[[:space:]]+-s)' <<< "$norm"; then
  echo "BLOCKED by Grimnir host-guard (ADR-010): destructive macOS security/Keychain command is prohibited in agent sessions." >&2
  exit 126
fi

# 2. Block any command directly referencing login.keychain or ~/Library/Keychains
if grep -Eiq '(login\.keychain(-db)?|Library/Keychains)' <<< "$norm"; then
  echo "BLOCKED by Grimnir host-guard (ADR-010): direct access to login.keychain-db / Library/Keychains is prohibited. Use agent.keychain-db via grimnir-sandbox." >&2
  exit 126
fi

exit 0
