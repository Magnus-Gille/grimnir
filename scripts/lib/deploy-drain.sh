#!/usr/bin/env bash
# Default-off maintenance-drain adapter for Hugin deploys (GRIM-250, HUGIN-421).
#
# When GRIMNIR_DEPLOY_DRAIN=0 (the default), deploy behavior is unchanged.
# When GRIMNIR_DEPLOY_DRAIN=1, deploying `hugin` drains task admission over
# loopback before invalidating the remote deploy marker and resumes admission
# on failure. Tokens stay inside the remote .env and are passed to curl via
# stdin header config (-H @-), never via argv or stdout.

deploy_drain_validate_config() {
  local enabled="${GRIMNIR_DEPLOY_DRAIN:-0}"
  local timeout_ms="${GRIMNIR_DEPLOY_DRAIN_TIMEOUT_MS:-120000}"
  local hold_ms="${GRIMNIR_DEPLOY_DRAIN_HOLD_MS:-900000}"
  local min_rem_ms="${GRIMNIR_DEPLOY_DRAIN_MIN_REMAINING_MS:-60000}"
  local val

  case "$enabled" in
    0|1) ;;
    *)
      echo "ERROR: GRIMNIR_DEPLOY_DRAIN must be 0 or 1 (got '$enabled')" >&2
      return 1
      ;;
  esac
  if [[ "$enabled" == "0" ]]; then
    return 0
  fi

  for val in "$timeout_ms" "$hold_ms" "$min_rem_ms"; do
    if [[ ! "$val" =~ ^[0-9]+$ ]]; then
      echo "ERROR: drain timings must be non-negative integers" >&2
      return 1
    fi
  done
  if (( min_rem_ms < 15000 || min_rem_ms >= hold_ms )); then
    echo "ERROR: GRIMNIR_DEPLOY_DRAIN_MIN_REMAINING_MS must be >= 15000 and < hold_ms" >&2
    return 1
  fi
  if (( timeout_ms > 600000 || hold_ms <= timeout_ms || hold_ms < 1000 || hold_ms > 3600000 )); then
    echo "ERROR: need timeout_ms <= 600000 and 1000 <= hold_ms <= 3600000 with hold_ms > timeout_ms" >&2
    return 1
  fi
}

# Build a remote shell script for `drain` or `resume`. Prints nothing secret.
# Exit codes emitted by the remote script: 0 ok, 4 disabled/unauthorized, 9 409 conflict, 1 error.
deploy_drain_remote_command() {
  local action="$1"
  local deploy_path="$2"
  local port="$3"
  local timeout_ms="${4:-120000}"
  local hold_ms="${5:-900000}"

  if [[ "$action" != "drain" && "$action" != "resume" ]]; then
    echo "ERROR: invalid drain action: $action" >&2
    return 1
  fi
  if [[ ! "$port" =~ ^[0-9]+$ ]]; then
    echo "ERROR: invalid drain port: $port" >&2
    return 1
  fi
  if [[ "$action" == "drain" ]]; then
    if [[ ! "$timeout_ms" =~ ^[0-9]+$ || ! "$hold_ms" =~ ^[0-9]+$ ]]; then
      echo "ERROR: invalid drain timings" >&2
      return 1
    fi
  fi

  local q_env_file q_url q_body
  q_env_file="$(printf '%q' "${deploy_path}/.env")"
  q_url="$(printf '%q' "http://127.0.0.1:${port}/admin/maintenance/${action}")"
  if [[ "$action" == "drain" ]]; then
    q_body="$(printf '%q' "{\"timeout_ms\":${timeout_ms},\"hold_ms\":${hold_ms}}")"
  else
    q_body="$(printf '%q' '{}')"
  fi

  cat <<EOF
set -euo pipefail
env_file=${q_env_file}
if [ ! -r "\$env_file" ]; then
  exit 4
fi
token="\$(sed -n 's/^HUGIN_MAINTENANCE_TOKEN=//p' "\$env_file" | head -n 1)"
token="\${token%\\r}"
if [ -z "\$token" ]; then
  exit 4
fi
tmp_body="\$(mktemp)"
trap 'rm -f "\$tmp_body"' EXIT
http_code="\$(printf 'Authorization: Bearer %s\\n' "\$token" | curl -sS --max-time 630 -o "\$tmp_body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' -H @- --data ${q_body} ${q_url})" || exit 1
cat "\$tmp_body"
case "\$http_code" in
  2[0-9][0-9]) exit 0 ;;
  401|404) exit 4 ;;
  409) exit 9 ;;
  *) exit 1 ;;
esac
EOF
}

deploy_drain_parse_ready() {
  node --input-type=commonjs -e '
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { raw += c; });
    process.stdin.on("end", () => {
      try {
        const s = JSON.parse(raw);
        if (s && s.ready === true && typeof s.process_instance_id === "string" && s.process_instance_id.length > 0) {
          process.stdout.write(s.process_instance_id);
          process.exit(0);
        }
      } catch {}
      process.exit(1);
    });
  '
}

deploy_drain_is_cap_spent() {
  node --input-type=commonjs -e '
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { raw += c; });
    process.stdin.on("end", () => {
      try {
        const s = JSON.parse(raw);
        process.exit(s && s.state === "open" ? 0 : 1);
      } catch {
        process.exit(1);
      }
    });
  '
}
