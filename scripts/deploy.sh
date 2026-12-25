#!/usr/bin/env bash
set -euo pipefail

# Grimnir deploy script — deploys services to Pi hosts via SSH.
# Usage: ./scripts/deploy.sh service[=/abs/path/to/worktree]@FULL_COMMIT_SHA [...]
# Every selected source requires its immutable expected revision. Use name@SHA
# for $HOME/repos/<repo>, or name=/path@SHA for an explicit worktree.
#
# Service list is read from services.json (the single source of truth).

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
GRIMNIR_DIR="$(dirname "$SCRIPT_DIR")"
REGISTRY="${REGISTRY_PATH:-$GRIMNIR_DIR/services.json}"
REGISTRY_JS="$SCRIPT_DIR/lib/registry.js"
REGISTRY_VALIDATOR="$SCRIPT_DIR/lib/validate-registry.js"
SYSTEMD_RENDER_HELPER="$SCRIPT_DIR/lib/render-systemd-units.sh"
# shellcheck source=scripts/lib/deploy-safety.sh
source "$SCRIPT_DIR/lib/deploy-safety.sh"
# shellcheck source=scripts/lib/deploy-source.sh
source "$SCRIPT_DIR/lib/deploy-source.sh"
# shellcheck source=scripts/lib/deploy-drain.sh
source "$SCRIPT_DIR/lib/deploy-drain.sh"

if ! deploy_drain_validate_config; then
  exit 1
fi

# Validate the full registry before producing JSON Lines deploy records. No
# network or filesystem mutation occurs before this gate passes.
if ! REGISTRY_PATH="$REGISTRY" node --input-type=commonjs "$REGISTRY_VALIDATOR"; then
  echo "ERROR: Refusing deploy because registry validation failed" >&2
  exit 1
fi

REGISTRY_PROFILE="$(REGISTRY_PATH="$REGISTRY" QUERY=profile node --input-type=commonjs "$REGISTRY_JS")"
SERVICES=()
deploy_rows="$(REGISTRY_PATH="$REGISTRY" QUERY=deploy node --input-type=commonjs "$REGISTRY_JS")" || {
  echo "ERROR: Refusing deploy because operational resolution failed" >&2
  exit 1
}
while IFS= read -r line; do
  [[ -n "$line" ]] && SERVICES+=("$line")
done <<< "$deploy_rows"

if [[ ${#SERVICES[@]} -eq 0 ]]; then
  echo "ERROR: No deployable services found in $REGISTRY" >&2
  exit 1
fi

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BOLD='\033[1m'
NC='\033[0m'

pass=0
fail=0
skip=0
results=()
registry_user="$(REGISTRY_PATH="$REGISTRY" QUERY=deployment-user node --input-type=commonjs "$REGISTRY_JS")"
if [[ -n "${DEPLOY_USER:-}" && "$DEPLOY_USER" != "$registry_user" ]]; then
  echo "ERROR: DEPLOY_USER disagrees with the configured operational mapping" >&2
  exit 1
fi
DEPLOY_USER="$registry_user"
LOCAL_REPOS_ROOT="${LOCAL_REPOS_ROOT:-$HOME/repos}"

if [[ ! "$DEPLOY_USER" =~ ^[a-z_][a-z0-9_-]*$ ]]; then
  echo "ERROR: DEPLOY_USER must be a safe POSIX account name" >&2
  exit 1
fi

service_field() {
  local record=$1 field=$2
  SERVICE_RECORD="$record" SERVICE_FIELD="$field" node --input-type=commonjs -e '
    var record = JSON.parse(process.env.SERVICE_RECORD);
    var value = record[process.env.SERVICE_FIELD];
    if (value !== null && typeof value === "object") {
      process.stdout.write(JSON.stringify(value));
    } else {
      process.stdout.write(String(value));
    }
  '
}

resolve_host() {
  local input=$1

  if [[ "$REGISTRY_PROFILE" == "public-v1" ]]; then
    echo "$input"
    return
  fi

  if [[ "$input" != *.local ]]; then
    echo "$input"
    return
  fi

  if ssh -o ConnectTimeout=2 -o BatchMode=yes "${DEPLOY_USER}@${input}" true &>/dev/null; then
    echo "$input"
    return
  fi

  local bare="${input%.local}"
  if ssh -o ConnectTimeout=5 -o BatchMode=yes "${DEPLOY_USER}@${bare}" true &>/dev/null; then
    echo >&2 "Note: $input not reachable, using Tailscale ($bare)"
    echo "$bare"
    return
  fi

  echo >&2 "ERROR: Cannot reach $input or $bare"
  return 1
}

build_locally() {
  local repo_path=$1

  if [[ ! -f "$repo_path/package.json" ]]; then
    echo "ERROR: $repo_path has no package.json but is marked needs_build=true" >&2
    return 1
  fi

  (
    cd "$repo_path"
    if [[ -f package-lock.json ]]; then
      npm ci --ignore-scripts
    else
      npm install --ignore-scripts
    fi
    npm run build
  )
}

resolve_local_path() {
  local service_name=$1 repo=$2
  local req req_name source_override

  # ${arr[@]+...} idiom: bash 3.2 (macOS) treats an empty array's "${arr[@]}"
  # as unbound under set -u. Keep the required no-args failure deterministic.
  for req in ${requested[@]+"${requested[@]}"}; do
    req_name=$(deployment_request_name "$req")
    if [[ "$req_name" == "$service_name" ]]; then
      source_override=$(deployment_request_source_override "$req")
      if [[ -n "$source_override" ]]; then
        echo "$source_override"
        return
      fi
    fi
  done

  echo "${LOCAL_REPOS_ROOT}/${repo}"
}

deployment_request_without_revision() {
  local request=$1
  if [[ "$request" == *@* ]]; then
    echo "${request%@*}"
  else
    echo "$request"
  fi
}

deployment_request_name() {
  local request_without_revision
  request_without_revision=$(deployment_request_without_revision "$1")
  if [[ "$request_without_revision" == *=* ]]; then
    echo "${request_without_revision%%=*}"
  else
    echo "$request_without_revision"
  fi
}

deployment_request_source_override() {
  local request_without_revision
  request_without_revision=$(deployment_request_without_revision "$1")
  if [[ "$request_without_revision" == *=* ]]; then
    echo "${request_without_revision#*=}"
  fi
}

deployment_request_expected_revision() {
  local request=$1
  if [[ "$request" == *@* ]]; then
    echo "${request##*@}"
  fi
}

request_matches_service() {
  local service_name=$1 req
  for req in ${requested[@]+"${requested[@]}"}; do
    if [[ "$(deployment_request_name "$req")" == "$service_name" ]]; then
      return 0
    fi
  done
  return 1
}

expected_revision_for_service() {
  local service_name=$1 req
  for req in ${requested[@]+"${requested[@]}"}; do
    if [[ "$(deployment_request_name "$req")" == "$service_name" ]]; then
      deployment_request_expected_revision "$req"
      return
    fi
  done
}

preflight_deploy_sources() {
  local req req_name expected_revision entry name repo deploy_mode local_path known duplicate seen_names=""

  if [[ ${#requested[@]} -eq 0 ]]; then
    echo "ERROR: deploy requires at least one service bound to an explicit full commit SHA" >&2
    echo "Usage: ./scripts/deploy.sh service[=/absolute/worktree]@FULL_COMMIT_SHA [...]" >&2
    return 1
  fi

  for req in ${requested[@]+"${requested[@]}"}; do
    req_name=$(deployment_request_name "$req")
    expected_revision=$(deployment_request_expected_revision "$req")
    if [[ -z "$req_name" ]] || ! is_full_commit_sha "$expected_revision"; then
      echo "ERROR: deploy source requires an explicit full commit SHA: $req" >&2
      echo "Usage: ./scripts/deploy.sh service[=/absolute/worktree]@FULL_COMMIT_SHA [...]" >&2
      return 1
    fi

    known=false
    for entry in "${SERVICES[@]}"; do
      name=$(service_field "$entry" name)
      if [[ "$name" == "$req_name" ]]; then
        known=true
        break
      fi
    done
    if [[ "$known" != "true" ]]; then
      echo "ERROR: unknown deployable service in request: $req_name" >&2
      return 1
    fi

    duplicate=false
    case " $seen_names " in
      *" $req_name "*) duplicate=true ;;
    esac
    if [[ "$duplicate" == "true" ]]; then
      echo "ERROR: duplicate deployment source request: $req_name" >&2
      return 1
    fi
    seen_names="${seen_names} ${req_name}"
  done

  # Validate the entire invocation before the first selected component can
  # build, invalidate a remote marker, sync, pull, or restart.
  for entry in "${SERVICES[@]}"; do
    name=$(service_field "$entry" name)
    request_matches_service "$name" || continue
    repo=$(service_field "$entry" repo)
    deploy_mode=$(service_field "$entry" deploy_mode)
    local_path=$(resolve_local_path "$name" "$repo")
    expected_revision=$(expected_revision_for_service "$name")
    if ! verify_deploy_source_revision "$local_path" "$expected_revision" true; then
      echo "ERROR: refusing deployment before any component mutation" >&2
      return 1
    fi
    if [[ "${deploy_mode:-rsync}" == "git-pull" ]] &&
       ! verify_expected_remote_revision \
         "$local_path" origin refs/heads/main "$expected_revision" true; then
      echo "ERROR: refusing git-pull deployment before marker invalidation" >&2
      return 1
    fi
  done
}

unit_rows() {
  local units_json=$1 fallback_name=$2 fallback_type=$3 fallback_scope=$4
  UNITS_JSON="$units_json" FALLBACK_NAME="$fallback_name" FALLBACK_TYPE="$fallback_type" FALLBACK_SCOPE="$fallback_scope" \
    node --input-type=commonjs -e '
      var units = [];
      try {
        units = JSON.parse(process.env.UNITS_JSON || "[]");
      } catch (_) {
        units = [];
      }
      if (!Array.isArray(units) || units.length === 0) {
        units = [{
          name: process.env.FALLBACK_NAME,
          type: process.env.FALLBACK_TYPE || "service",
          scope: process.env.FALLBACK_SCOPE || "system"
        }];
      }
      units.forEach(function (u) {
        process.stdout.write([
          u.name,
          u.type || "service",
          u.scope || "system",
          u.type === "timer" ? (u.timer_semantics || "recurring") : "",
          u.type === "timer" ? (u.service_name || u.name) : "",
          u.type === "timer" && u.service_name ? "true" : "false",
          u.boot_enable === true ? "true" : "false"
        ].join("|") + "\n");
      });
    '
}

timer_targets_declared_service() {
  local timer_file=$1 expected_service=$2
  awk -v expected="${expected_service}.service" '
    /^[[:space:]]*\[[^]]+\][[:space:]]*$/ {
      section = $0
      gsub(/^[[:space:]]*\[|\][[:space:]]*$/, "", section)
      in_timer = (section == "Timer")
      next
    }
    in_timer && /^[[:space:]]*Unit[[:space:]]*=/ {
      value = $0
      sub(/^[[:space:]]*Unit[[:space:]]*=[[:space:]]*/, "", value)
      sub(/[[:space:]]*$/, "", value)
      count++
      if (value != expected) valid = 0
      else if (valid == 0 && count == 1) valid = 1
    }
    END { exit !(count == 1 && valid == 1) }
  ' "$timer_file"
}

preflight_local_unit_sources() {
  local local_path=$1 units_json=$2 fallback_name=$3 fallback_type=$4 fallback_scope=$5 render_enabled=${6:-false} deploy_path=${7:-} allowed_env_files=${8:-}
  local rows unit_name unit_kind unit_actual_scope unit_timer_semantics unit_service_name unit_companion_required unit_boot_enable unit_file companion_file source

  rows="$(unit_rows "$units_json" "$fallback_name" "$fallback_type" "$fallback_scope")"
  while IFS='|' read -r unit_name unit_kind unit_actual_scope unit_timer_semantics unit_service_name unit_companion_required unit_boot_enable; do
    [[ -n "$unit_name" ]] || continue
    unit_file="${unit_name}.${unit_kind}"
    if ! preflight_local_install_ready_unit_source "$local_path" "$unit_file" true "$render_enabled"; then
      return 1
    fi
    # Byte-for-byte units carry literal WorkingDirectory/EnvironmentFile
    # paths (render_enabled units use <deploy-path>/<home> placeholders
    # resolved and validated at render time instead). Refuse before any
    # remote call when either contradicts this component's deploy_path
    # (issue #146).
    if [[ "$render_enabled" != "true" ]] && source=$(resolve_local_unit_source "$local_path" "$unit_file"); then
      if ! preflight_unit_target_containment "$source" "$unit_file" "$deploy_path" "$fallback_name" "$allowed_env_files"; then
        return 1
      fi
    fi
    if [[ "$unit_kind" == "timer" ]]; then
      if [[ "$unit_companion_required" == "true" ]]; then
        source=$(resolve_local_unit_source "$local_path" "$unit_file")
        if ! timer_targets_declared_service "$source" "$unit_service_name"; then
          echo "ERROR: timer $unit_file must declare Unit=${unit_service_name}.service" >&2
          return 1
        fi
      fi
      companion_file="${unit_service_name:-$unit_name}.service"
      if ! preflight_local_install_ready_unit_source "$local_path" "$companion_file" "$unit_companion_required" "$render_enabled"; then
        return 1
      fi
      if [[ "$render_enabled" != "true" ]] && source=$(resolve_local_unit_source "$local_path" "$companion_file"); then
        if ! preflight_unit_target_containment "$source" "$companion_file" "$deploy_path" "$fallback_name" "$allowed_env_files"; then
          return 1
        fi
      fi
    fi
  done <<< "$rows"
}

# Build the remote User/EnvironmentFile preflight + pre-overwrite backup
# fragment for one byte-for-byte unit source (see
# prepare_unit_target_preflight_and_backup_command). Returns empty when the
# unit has no local source (an absent optional timer companion): rsync
# mirrors deletions and git-pull mode pulls the identical commit, so remote
# presence always matches local presence and there is nothing to guard.
build_unit_target_guard() {
  local local_path=$1 unit_file=$2 privileged=$3
  local source WORKING_DIRECTORY ENV_FILES UNIT_USER

  source=$(resolve_local_unit_source "$local_path" "$unit_file") || return 0
  read_unit_service_directives "$source"
  prepare_unit_target_preflight_and_backup_command "$privileged" "$unit_file" "$UNIT_USER" \
    "${ENV_FILES[@]+"${ENV_FILES[@]}"}"
}

health_path_rows() {
  local health_json=$1
  HEALTH_JSON="$health_json" node --input-type=commonjs -e '
    var health = JSON.parse(process.env.HEALTH_JSON || "null");
    var paths = health && Array.isArray(health.paths) ? health.paths : ["/health", "/api/health"];
    paths.forEach(function (path) { process.stdout.write(path + "\n"); });
  '
}

network_health_check() {
  local host=$1 port=$2 health_json=$3 path health_ok=false attempt
  attempt=1
  while [[ "$attempt" -le 5 ]]; do
    while IFS= read -r path; do
      [[ -n "$path" ]] || continue
      if curl -fsS --max-time 3 "http://${host}:${port}${path}" >/dev/null 2>&1; then
        health_ok=true
        break
      fi
    done < <(health_path_rows "$health_json")
    [[ "$health_ok" == "true" ]] && break
    sleep 1
    attempt=$((attempt + 1))
  done
  if [[ "$health_ok" != "true" ]]; then
    echo "ERROR: network-boundary health check failed for ${host}:${port}" >&2
    return 1
  fi
}

rsync_exclude_rows() {
  local excludes_json=$1
  RSYNC_EXCLUDES_JSON="$excludes_json" node --input-type=commonjs -e '
    var excludes = JSON.parse(process.env.RSYNC_EXCLUDES_JSON || "[]");
    excludes.forEach(function (exclude) { process.stdout.write(exclude + "\n"); });
  '
}

previous_accepted_commit="unknown"

invalidate_remote_deploy_marker() {
  local remote=$1 deploy_path=$2 command output line marker_result=""
  previous_accepted_commit="unknown"
  command=$(prepare_deploy_marker_invalidation_command "$deploy_path")

  # This is a separate round trip by design: no code-tree mutation may begin
  # unless the remote confirms that the accepted-deployment marker is absent.
  if ! output=$(ssh -o ConnectTimeout=10 "$remote" "$command" 2>&1); then
    [[ -n "$output" ]] && echo "$output" >&2
    echo "ERROR: Could not confirm deployment-marker invalidation; no code mutation attempted" >&2
    return 1
  fi
  while IFS= read -r line; do
    case "$line" in
      DEPLOY_MARKER_INVALIDATED:*) marker_result=${line#DEPLOY_MARKER_INVALIDATED:} ;;
    esac
  done <<< "$output"
  if [[ "$marker_result" == "unknown" ]]; then
    previous_accepted_commit="unknown"
  elif [[ "$marker_result" =~ ^[0-9a-fA-F]{40,64}$ ]]; then
    previous_accepted_commit="$marker_result"
  else
    echo "ERROR: Remote did not provide a trustworthy marker-invalidation receipt; no code mutation attempted" >&2
    return 1
  fi
  echo "Previous accepted deployment: ${previous_accepted_commit} (marker invalidated)"
}

report_markerless_failure() {
  echo "Deployment state is markerless/unknown; rollback candidate: ${previous_accepted_commit}" >&2
}

deploy_service() {
  local name=$1 repo=$2 host=$3 deploy_path=$4 unit_type=$5 needs_build=$6 unit_scope=${7:-system} deploy_mode=${8:-rsync} units_json=${9:-[]}
  local rsync_excludes_json=${10:-[]} health_port=${11:-}
  local persistent_paths_json=${12:-[]} systemd_runtime_json=${13:-null} health_check_json=${14:-null}
  local expected_revision=${15:-}
  local external_env_files=${16:-}
  local local_path
  local remote_host
  local remote
  local branch
  local commit
  local commit_full
  local dirty_state
  local q_deploy_path
  local render_enabled=false health_boundary=host health_probe_host=

  if [[ "$systemd_runtime_json" != "null" && -n "$systemd_runtime_json" ]]; then
    render_enabled=true
  fi
  if [[ "$health_check_json" != "null" && -n "$health_check_json" ]]; then
    health_boundary=$(HEALTH_JSON="$health_check_json" node --input-type=commonjs -e \
      'process.stdout.write(JSON.parse(process.env.HEALTH_JSON).boundary)')
    health_probe_host=$(HEALTH_JSON="$health_check_json" node --input-type=commonjs -e '
      var host = JSON.parse(process.env.HEALTH_JSON).host;
      if (typeof host === "string") process.stdout.write(host);
    ')
  fi

  echo -e "\n${BOLD}=== ${name} (${host}) ===${NC}"

  local_path=$(resolve_local_path "$name" "$repo")

  # Re-check at the per-component boundary to narrow the gap between the
  # invocation-wide preflight and any local build or remote mutation.
  if ! verify_deploy_source_revision "$local_path" "$expected_revision"; then
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi
  branch=$(git -C "$local_path" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")
  commit=$(git -C "$local_path" rev-parse --short HEAD 2>/dev/null || echo "unknown")
  commit_full=$(git -C "$local_path" rev-parse HEAD 2>/dev/null || echo "$commit")
  if [[ "$deploy_mode" == "git-pull" ]]; then
    # git-pull mode ships origin/main on the remote — the local tree is not
    # the source, so its branch/dirtiness is informational only.
    echo "Source: origin/main (deploy_mode=git-pull — local tree not shipped; local: ${branch} @ ${commit})"
    if ! verify_expected_remote_revision \
        "$local_path" origin refs/heads/main "$expected_revision"; then
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
  else
    if [[ -n "$(git -C "$local_path" status --porcelain 2>/dev/null)" ]]; then
      echo "ERROR: Refusing rsync deploy from a dirty working tree: $local_path" >&2
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
    dirty_state="clean"
    echo "Source: ${local_path} (${branch} @ ${commit}, ${dirty_state})"
  fi

  # Central deploy installs declared units byte-for-byte. Reject a missing
  # source, a component-owned template, or a unit whose WorkingDirectory /
  # EnvironmentFile contradicts this component's registry deploy_path --
  # before build, marker invalidation, host resolution, or any remote
  # mutation, in both deploy modes. This is the ordering fix for issue #146:
  # the incident stopped a healthy service and only then discovered the
  # rsync-target vs. unit-target contradiction; the same check now runs
  # before either target is ever touched.
  if ! preflight_local_unit_sources "$local_path" "$units_json" "$name" "$unit_type" "$unit_scope" "$render_enabled" "$deploy_path" "$external_env_files"; then
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi

  if ! remote_host=$(resolve_host "$host"); then
    echo -e "${RED}FAILED${NC}"
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi
  remote="${DEPLOY_USER}@${remote_host}"
  q_deploy_path=$(posix_shell_quote "$deploy_path")

  # Build locally before syncing if runtime expects generated artifacts like dist/
  # (irrelevant in git-pull mode — nothing local is shipped)
  if [[ "$needs_build" == "true" && "$deploy_mode" != "git-pull" ]]; then
    echo "==> Building locally..."
    if ! build_locally "$local_path"; then
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
    # The build may generate or rewrite unit files. Revalidate the exact
    # artifacts that will be shipped before the first remote mutation.
    if ! preflight_local_unit_sources "$local_path" "$units_json" "$name" "$unit_type" "$unit_scope" "$render_enabled" "$deploy_path" "$external_env_files"; then
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
  fi

  # Optional maintenance drain for hugin (GRIM-250). Default off (GRIMNIR_DEPLOY_DRAIN=0).
  # When enabled, drain fails closed before marker invalidation and resumes on any error.
  local drain_active=0 drain_cmd="" drain_json="" drain_rc=0 drain_instance="" resume_cmd=""
  if [[ "$name" == "hugin" && "${GRIMNIR_DEPLOY_DRAIN:-0}" == "1" && -n "$health_port" && "$health_port" != "null" ]]; then
    echo "==> Draining hugin task admission (GRIMNIR_DEPLOY_DRAIN=1)..."
    drain_cmd="$(deploy_drain_remote_command drain "$deploy_path" "$health_port" "${GRIMNIR_DEPLOY_DRAIN_TIMEOUT_MS:-120000}" "${GRIMNIR_DEPLOY_DRAIN_HOLD_MS:-900000}")"
    drain_active=1
    drain_json="$(ssh -o ConnectTimeout=10 "$remote" "$drain_cmd")" || drain_rc=$?
    if (( drain_rc != 0 )); then
      if (( drain_rc == 4 )); then
        drain_active=0
        echo "ERROR: maintenance drain unavailable (HUGIN_MAINTENANCE_TOKEN missing or disabled)" >&2
      elif (( drain_rc == 9 )); then
        if printf '%s' "$drain_json" | deploy_drain_is_cap_spent; then
          drain_active=0
          echo "ERROR: drain refused (60-minute hold cap spent, state open); deploy aborted" >&2
        else
          echo "ERROR: hugin busy (admitted work did not finish before timeout); deploy aborted" >&2
        fi
      else
        echo "ERROR: maintenance drain failed (exit ${drain_rc}); deploy aborted" >&2
      fi
      if (( drain_active == 1 )); then
        resume_cmd="$(deploy_drain_remote_command resume "$deploy_path" "$health_port")"
        ssh -o ConnectTimeout=10 "$remote" "$resume_cmd" >/dev/null || echo "WARNING: drain resume failed; lease expiry or restart reopens admission" >&2
      fi
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
    if ! drain_instance="$(printf '%s' "$drain_json" | deploy_drain_parse_ready)"; then
      echo "ERROR: drain response was not a ready snapshot; deploy aborted" >&2
      resume_cmd="$(deploy_drain_remote_command resume "$deploy_path" "$health_port")"
      ssh -o ConnectTimeout=10 "$remote" "$resume_cmd" >/dev/null || echo "WARNING: drain resume failed; lease expiry or restart reopens admission" >&2
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
    echo "    Drained; instance ${drain_instance}"
  fi

  if ! invalidate_remote_deploy_marker "$remote" "$deploy_path"; then
    if (( drain_active == 1 )); then
      resume_cmd="$(deploy_drain_remote_command resume "$deploy_path" "$health_port")"
      ssh -o ConnectTimeout=10 "$remote" "$resume_cmd" >/dev/null || echo "WARNING: drain resume failed; lease expiry or restart reopens admission" >&2
    fi
    echo -e "${RED}FAILED${NC}"
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi

  if [[ "$deploy_mode" == "git-pull" ]]; then
    # git-pull mode (Option A, docs/role-separation.md): the checkout IS the
    # deployment. Fast-forward it to origin/main — never force, never rsync —
    # so checkout == HEAD == origin/main by construction. A dirty tree or
    # diverged branch fails loudly here and trips the registry-checkout alarm.
    echo "==> Updating ${remote}:${deploy_path} via git pull --ff-only..."
    # Post-conditions are checked explicitly because `pull --ff-only` exits 0
    # in two bad states (codex review, PR #54): a local main AHEAD of origin
    # (stray commit — the #44 incident class) and unrelated dirty tracked
    # files. Either would let the stamp certify a non-canonical tree, so both
    # fail the deploy loudly instead.
    local pull_cmd
    pull_cmd="git -C ${q_deploy_path} fetch --quiet origin && "
    pull_cmd+="if [ \"\$(git -C ${q_deploy_path} rev-parse origin/main)\" != $(posix_shell_quote "$expected_revision") ]; then echo 'ERROR: origin/main != expected deployment revision after fetch' >&2; exit 1; fi && "
    pull_cmd+="git -C ${q_deploy_path} checkout --quiet main && "
    pull_cmd+="git -C ${q_deploy_path} pull --ff-only --quiet origin main && "
    pull_cmd+="if [ -n \"\$(git -C ${q_deploy_path} status --porcelain)\" ]; then echo 'ERROR: checkout dirty after pull' >&2; exit 1; fi && "
    pull_cmd+="if [ \"\$(git -C ${q_deploy_path} rev-parse HEAD)\" != $(posix_shell_quote "$expected_revision") ]; then echo 'ERROR: HEAD != expected deployment revision after pull' >&2; exit 1; fi"
    # shellcheck disable=SC2029 # deploy_path is a local var; intentional client-side expansion
    if ! ssh -o ConnectTimeout=10 "$remote" "$pull_cmd"; then
      report_markerless_failure
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
  else

  echo "==> Syncing to ${remote}:${deploy_path}..."
  local prepare_destination_cmd
  prepare_destination_cmd=$(prepare_rsync_destination_command "$deploy_path")
  # shellcheck disable=SC2029 # deploy_path is a local var; intentional client-side expansion
  if ! ssh "$remote" "$prepare_destination_cmd"; then
    report_markerless_failure
    echo -e "${RED}FAILED${NC}"
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi
  local rsync_exclude rsync_args
  rsync_args=(-az --delete
    --exclude='node_modules/'
    --exclude='.git'
    --exclude='.git/'
    --exclude='.env'
    --exclude='/tests/'
    --exclude='.DS_Store'
    --exclude='.deployed-commit')
  while IFS= read -r rsync_exclude; do
    [[ -n "$rsync_exclude" ]] && rsync_args+=("--exclude=${rsync_exclude}")
  done < <(rsync_exclude_rows "$rsync_excludes_json")
  if ! rsync "${rsync_args[@]}" "$local_path/" "${remote}:$(posix_shell_quote "${deploy_path}/")"; then
    report_markerless_failure
    echo -e "${RED}FAILED${NC}"
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi

  echo "==> Installing production dependencies on ${remote_host}..."
  # shellcheck disable=SC2029 # deploy_path is a local var; intentional client-side expansion
  if ! ssh "$remote" "cd ${q_deploy_path} && if [ -f package.json ]; then if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi; fi"; then
    report_markerless_failure
    echo -e "${RED}FAILED${NC}"
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
    return
  fi

  fi # end rsync-mode block (deploy_mode != git-pull)

  if [[ "$render_enabled" == "true" ]]; then
    echo "==> Rendering and preflighting systemd units on ${remote_host}..."
    local render_cmd render_output
    render_cmd="bash -s -- ${q_deploy_path} $(posix_shell_quote "$systemd_runtime_json") "
    render_cmd+="$(posix_shell_quote "$units_json") $(posix_shell_quote "$persistent_paths_json")"
    if ! render_output=$(ssh -o ConnectTimeout=10 "$remote" "$render_cmd" < "$SYSTEMD_RENDER_HELPER" 2>&1); then
      [[ -n "$render_output" ]] && echo "$render_output" >&2
      report_markerless_failure
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
    if ! echo "$render_output" | grep -Fxq "SYSTEMD_UNITS_PREPARED"; then
      [[ -n "$render_output" ]] && echo "$render_output" >&2
      echo "ERROR: remote systemd renderer returned no trustworthy preparation receipt" >&2
      report_markerless_failure
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
      return
    fi
  fi

  local cmd="cd ${q_deploy_path} && "
  local rows unit_name unit_kind unit_actual_scope unit_timer_semantics unit_service_name unit_companion_required unit_boot_enable unit_file companion_file
  local timer_entry timer_name timer_semantics timer_next_check
  local q_unit_src q_unit_root q_user_dest q_system_dest q_unit_label unit_guard companion_guard
  local unit_target_guard companion_target_guard
  local user_needs_reload=false system_needs_reload=false
  local user_services=() system_services=() user_timers=() system_timers=()
  local user_boot_services=() system_boot_services=()

  rows="$(unit_rows "$units_json" "$name" "$unit_type" "$unit_scope")"
  while IFS='|' read -r unit_name unit_kind unit_actual_scope unit_timer_semantics unit_service_name unit_companion_required unit_boot_enable; do
    [[ -n "$unit_name" ]] || continue
    unit_file="${unit_name}.${unit_kind}"
    q_unit_src=$(posix_shell_quote "systemd/${unit_file}")
    q_unit_root=$(posix_shell_quote "$unit_file")
    q_user_dest=$(posix_shell_quote ".config/systemd/user/${unit_file}")
    q_system_dest=$(posix_shell_quote "/etc/systemd/system/${unit_file}")
    q_unit_label=$(posix_shell_quote "$unit_file")

    if [[ "$unit_actual_scope" == "user" ]]; then
      if [[ "$render_enabled" != "true" ]]; then
        cmd+="unit_src=''; for f in ${q_unit_src} ${q_unit_root}; do [ -f \"\$f\" ] && unit_src=\"\$f\" && break; done; "
        cmd+="[ -n \"\$unit_src\" ] || { printf 'ERROR: unit file missing: %s\\n' ${q_unit_label} >&2; exit 1; }; "
        unit_guard=$(prepare_remote_install_ready_unit_check_command unit_src "$unit_file")
        unit_target_guard=$(build_unit_target_guard "$local_path" "$unit_file" false)
        cmd+="${unit_guard} && "
        cmd+="dest=\"\$HOME\"/${q_user_dest} && "
        cmd+="${unit_target_guard}"
        cmd+="install -D -m644 \"\$unit_src\" \"\$dest\" && "
      fi
      user_needs_reload=true
      if [[ "$unit_kind" == "service" ]]; then
        user_services+=("$unit_name")
        if [[ "$unit_boot_enable" == "true" ]]; then
          user_boot_services+=("$unit_name")
        fi
      elif [[ "$unit_kind" == "timer" ]]; then
        if [[ "$render_enabled" != "true" ]]; then
          companion_file="${unit_service_name:-$unit_name}.service"
          q_unit_src=$(posix_shell_quote "systemd/${companion_file}")
          q_unit_root=$(posix_shell_quote "$companion_file")
          q_user_dest=$(posix_shell_quote ".config/systemd/user/${companion_file}")
          companion_target_guard=$(build_unit_target_guard "$local_path" "$companion_file" false)
          cmd+="companion_src=''; for f in ${q_unit_src} ${q_unit_root}; do [ -f \"\$f\" ] && companion_src=\"\$f\" && break; done; "
          if [[ "$unit_companion_required" == "true" ]]; then
            cmd+="[ -n \"\$companion_src\" ] || { printf 'ERROR: declared timer companion missing: %s\\n' $(posix_shell_quote "$companion_file") >&2; exit 1; }; "
          fi
          companion_guard=$(prepare_remote_install_ready_unit_check_command companion_src "$companion_file")
          cmd+="if [ -n \"\$companion_src\" ]; then dest=\"\$HOME\"/${q_user_dest} && ${companion_guard} && ${companion_target_guard}install -D -m644 \"\$companion_src\" \"\$dest\"; fi && "
        fi
        user_timers+=("${unit_name}|${unit_timer_semantics}")
      fi
    else
      if [[ "$render_enabled" != "true" ]]; then
        cmd+="unit_src=''; for f in ${q_unit_src} ${q_unit_root}; do [ -f \"\$f\" ] && unit_src=\"\$f\" && break; done; "
        cmd+="[ -n \"\$unit_src\" ] || { printf 'ERROR: unit file missing: %s\\n' ${q_unit_label} >&2; exit 1; }; "
        unit_guard=$(prepare_remote_install_ready_unit_check_command unit_src "$unit_file")
        unit_target_guard=$(build_unit_target_guard "$local_path" "$unit_file" true)
        cmd+="${unit_guard} && "
        cmd+="dest=${q_system_dest} && "
        cmd+="${unit_target_guard}"
        cmd+="sudo install -D -m644 \"\$unit_src\" \"\$dest\" && "
      fi
      system_needs_reload=true
      if [[ "$unit_kind" == "service" ]]; then
        system_services+=("$unit_name")
        if [[ "$unit_boot_enable" == "true" ]]; then
          system_boot_services+=("$unit_name")
        fi
      elif [[ "$unit_kind" == "timer" ]]; then
        if [[ "$render_enabled" != "true" ]]; then
          companion_file="${unit_service_name:-$unit_name}.service"
          q_unit_src=$(posix_shell_quote "systemd/${companion_file}")
          q_unit_root=$(posix_shell_quote "$companion_file")
          q_system_dest=$(posix_shell_quote "/etc/systemd/system/${companion_file}")
          companion_target_guard=$(build_unit_target_guard "$local_path" "$companion_file" true)
          cmd+="companion_src=''; for f in ${q_unit_src} ${q_unit_root}; do [ -f \"\$f\" ] && companion_src=\"\$f\" && break; done; "
          if [[ "$unit_companion_required" == "true" ]]; then
            cmd+="[ -n \"\$companion_src\" ] || { printf 'ERROR: declared timer companion missing: %s\\n' $(posix_shell_quote "$companion_file") >&2; exit 1; }; "
          fi
          companion_guard=$(prepare_remote_install_ready_unit_check_command companion_src "$companion_file")
          cmd+="if [ -n \"\$companion_src\" ]; then dest=${q_system_dest} && ${companion_guard} && ${companion_target_guard}sudo install -D -m644 \"\$companion_src\" \"\$dest\"; fi && "
        fi
        system_timers+=("${unit_name}|${unit_timer_semantics}")
      fi
    fi
  done <<< "$rows"

  if [[ "$user_needs_reload" == "true" ]]; then
    cmd+="systemctl --user daemon-reload && "
  fi
  if [[ "$system_needs_reload" == "true" ]]; then
    cmd+="sudo systemctl daemon-reload && "
  fi
  # Explicit boot-enablement policy (issue #194): only services declaring
  # boot_enable=true are ever enabled. Default is never-enable, so static,
  # triggered, oneshot, or stopped services are preserved untouched. Enable
  # runs before restart so a fresh install persists across reboot, and the
  # is-enabled readback below gates the deployed marker.
  for unit_name in ${user_boot_services[@]+"${user_boot_services[@]}"}; do
    cmd+="systemctl --user enable $(posix_shell_quote "${unit_name}.service") && "
  done
  for unit_name in ${system_boot_services[@]+"${system_boot_services[@]}"}; do
    cmd+="sudo systemctl enable $(posix_shell_quote "${unit_name}.service") && "
  done
  for unit_name in ${user_services[@]+"${user_services[@]}"}; do
    cmd+="systemctl --user restart $(posix_shell_quote "${unit_name}.service") && "
  done
  for unit_name in ${system_services[@]+"${system_services[@]}"}; do
    # Kill any leftover user-unit instance holding the port before the system unit restarts.
    cmd+="{ systemctl --user stop $(posix_shell_quote "${unit_name}.service") 2>/dev/null || true; } && "
    cmd+="{ systemctl --user disable $(posix_shell_quote "${unit_name}.service") 2>/dev/null || true; } && "
    cmd+="sudo systemctl restart $(posix_shell_quote "${unit_name}.service") && "
  done
  for timer_entry in ${user_timers[@]+"${user_timers[@]}"}; do
    IFS='|' read -r timer_name timer_semantics <<< "$timer_entry"
    cmd+="systemctl --user enable $(posix_shell_quote "${timer_name}.timer") && "
    cmd+="systemctl --user restart $(posix_shell_quote "${timer_name}.timer") && "
  done
  for timer_entry in ${system_timers[@]+"${system_timers[@]}"}; do
    IFS='|' read -r timer_name timer_semantics <<< "$timer_entry"
    cmd+="sudo systemctl enable $(posix_shell_quote "${timer_name}.timer") && "
    cmd+="sudo systemctl restart $(posix_shell_quote "${timer_name}.timer") && "
  done
  # A successful restart/enable command is only an accepted deployment when
  # every declared unit remains active and any declared HTTP health endpoint
  # answers successfully. The prior marker was invalidated before mutation, so
  # every failure remains explicitly markerless/unknown until rollback/redeploy.
  for unit_name in ${user_services[@]+"${user_services[@]}"}; do
    cmd+="systemctl --user is-active --quiet $(posix_shell_quote "${unit_name}.service") && "
  done
  for unit_name in ${system_services[@]+"${system_services[@]}"}; do
    cmd+="sudo systemctl is-active --quiet $(posix_shell_quote "${unit_name}.service") && "
  done
  # Boot-enablement readback (issue #194): a boot-enabled service must read
  # back enabled as well as active, in its own scope. Any failure chains with
  # && so the .deployed-commit stamp below never runs.
  for unit_name in ${user_boot_services[@]+"${user_boot_services[@]}"}; do
    cmd+="systemctl --user is-enabled --quiet $(posix_shell_quote "${unit_name}.service") && "
  done
  for unit_name in ${system_boot_services[@]+"${system_boot_services[@]}"}; do
    cmd+="sudo systemctl is-enabled --quiet $(posix_shell_quote "${unit_name}.service") && "
  done
  for timer_entry in ${user_timers[@]+"${user_timers[@]}"}; do
    IFS='|' read -r timer_name timer_semantics <<< "$timer_entry"
    cmd+="systemctl --user is-active --quiet $(posix_shell_quote "${timer_name}.timer") && "
    if [[ "$timer_semantics" == "recurring" ]]; then
      timer_next_check=$(prepare_recurring_timer_next_check_command user "${timer_name}.timer")
      cmd+="${timer_next_check} && "
    fi
  done
  for timer_entry in ${system_timers[@]+"${system_timers[@]}"}; do
    IFS='|' read -r timer_name timer_semantics <<< "$timer_entry"
    cmd+="sudo systemctl is-active --quiet $(posix_shell_quote "${timer_name}.timer") && "
    if [[ "$timer_semantics" == "recurring" ]]; then
      timer_next_check=$(prepare_recurring_timer_next_check_command system "${timer_name}.timer")
      cmd+="${timer_next_check} && "
    fi
  done
  if [[ -n "$health_port" && "$health_port" != "null" && "$health_boundary" == "host" ]]; then
    local health_path q_health_path
    cmd+="{ health_ok=false; for attempt in 1 2 3 4 5; do "
    cmd+="for target in localhost 127.0.0.1 \$(hostname -I 2>/dev/null || true); do "
    cmd+="[ -n \"\$target\" ] || continue; case \"\$target\" in *:*) continue ;; esac; "
    cmd+="for path in "
    while IFS= read -r health_path; do
      [[ -n "$health_path" ]] || continue
      q_health_path=$(posix_shell_quote "$health_path")
      cmd+="${q_health_path} "
    done < <(health_path_rows "$health_check_json")
    cmd+="; do if curl -fsS --max-time 3 \"http://\${target}:${health_port}\${path}\" >/dev/null 2>&1; then health_ok=true; break 2; fi; done; done; "
    cmd+="[ \"\$health_ok\" = true ] && break; sleep 1; done; "
    cmd+="[ \"\$health_ok\" = true ] || { printf 'ERROR: health check failed on port %s\\n' $(posix_shell_quote "$health_port") >&2; exit 1; }; } && "
  fi
  # Stamp the deployed commit so Heimdall's drift detector has an authoritative
  # source (excluded from rsync above so --delete won't clobber it). Heimdall
  # reads <deploy_path>/.deployed-commit instead of trusting /health (often no
  # commit) or an on-Pi .git (rsync deployments remove repository metadata).
  if [[ "$health_boundary" == "network" ]]; then
    cmd+="echo 'DEPLOY_READY'"
  elif [[ "$deploy_mode" == "git-pull" ]]; then
    # In git-pull mode the remote HEAD is the ground truth (origin/main was
    # just pulled) — stamp that, not the local checkout's commit.
    cmd+="git rev-parse HEAD > .deployed-commit && "
  else
    cmd+="printf '%s\\n' $(posix_shell_quote "$commit_full") > .deployed-commit && "
  fi
  if [[ "$health_boundary" != "network" ]]; then
    cmd+="echo 'DEPLOY_OK'"
  fi

  local output
  if output=$(ssh -o ConnectTimeout=10 "$remote" "$cmd" 2>&1); then
    if [[ "$health_boundary" == "network" ]] && echo "$output" | grep -q "DEPLOY_READY"; then
      if ! network_health_check "$health_probe_host" "$health_port" "$health_check_json"; then
        report_markerless_failure
        echo -e "${RED}FAILED${NC}"
        results+=("${RED}✗${NC} ${name}")
        fail=$((fail + 1))
        return
      fi
      local stamp_cmd
      if [[ "$deploy_mode" == "git-pull" ]]; then
        stamp_cmd="cd ${q_deploy_path} && git rev-parse HEAD > .deployed-commit && echo DEPLOY_OK"
      else
        stamp_cmd="cd ${q_deploy_path} && printf '%s\\n' $(posix_shell_quote "$commit_full") > .deployed-commit && echo DEPLOY_OK"
      fi
      if ! output=$(ssh -o ConnectTimeout=10 "$remote" "$stamp_cmd" 2>&1) ||
         ! echo "$output" | grep -q "DEPLOY_OK"; then
        [[ -n "$output" ]] && echo "$output"
        report_markerless_failure
        echo -e "${RED}FAILED${NC}"
        results+=("${RED}✗${NC} ${name}")
        fail=$((fail + 1))
        return
      fi
      echo -e "${GREEN}OK${NC}"
      results+=("${GREEN}✓${NC} ${name}")
      pass=$((pass + 1))
    elif [[ "$health_boundary" == "network" ]]; then
      [[ -n "$output" ]] && echo "$output"
      echo "ERROR: remote restart gates returned no trustworthy readiness receipt" >&2
      report_markerless_failure
      echo -e "${RED}FAILED${NC}"
      results+=("${RED}✗${NC} ${name}")
      fail=$((fail + 1))
    elif echo "$output" | grep -q "DEPLOY_OK"; then
      echo -e "${GREEN}OK${NC}"
      results+=("${GREEN}✓${NC} ${name}")
      pass=$((pass + 1))
    else
      echo "$output"
      echo -e "${YELLOW}WARN — completed but no OK marker${NC}"
      results+=("${YELLOW}?${NC} ${name}")
      skip=$((skip + 1))
    fi
  else
    echo "$output"
    report_markerless_failure
    echo -e "${RED}FAILED${NC}"
    results+=("${RED}✗${NC} ${name}")
    fail=$((fail + 1))
  fi
}

# Validate and deploy only the explicitly revision-bound requests.
requested=("$@")

if ! preflight_deploy_sources; then
  exit 1
fi

for entry in "${SERVICES[@]}"; do
  name=$(service_field "$entry" name)
  repo=$(service_field "$entry" repo)
  host=$(service_field "$entry" host)
  deploy_path=$(service_field "$entry" deploy_path)
  unit_type=$(service_field "$entry" unit_type)
  needs_build=$(service_field "$entry" needs_build)
  unit_scope=$(service_field "$entry" unit_scope)
  deploy_mode=$(service_field "$entry" deploy_mode)
  units_json=$(service_field "$entry" systemd_units)
  rsync_excludes_json=$(service_field "$entry" rsync_excludes)
  health_port=$(service_field "$entry" port)
  persistent_paths_json=$(service_field "$entry" persistent_paths)
  systemd_runtime_json=$(service_field "$entry" systemd_runtime)
  health_check_json=$(service_field "$entry" health_check)
  external_env_json=$(service_field "$entry" external_environment_files)
  # Newline-separated exact-path allowlist for the containment guard. The
  # registry validator runs before any deploy, so a non-array here can only
  # mean "absent" (service_field prints "undefined") and yields an empty
  # list, which changes nothing: undeclared external files still fail.
  external_env_files=$(EXTERNAL_ENV_JSON="$external_env_json" node --input-type=commonjs -e '
    var list = [];
    try { list = JSON.parse(process.env.EXTERNAL_ENV_JSON || "[]"); } catch (_) { list = []; }
    if (!Array.isArray(list)) list = [];
    list.forEach(function (p) { if (typeof p === "string" && p) process.stdout.write(p + "\n"); });
  ')

  request_matches_service "$name" || continue

  expected_revision=$(expected_revision_for_service "$name")
  deploy_service "$name" "$repo" "$host" "$deploy_path" "$unit_type" "$needs_build" "${unit_scope:-system}" "${deploy_mode:-rsync}" "${units_json:-[]}" "${rsync_excludes_json:-[]}" "${health_port:-}" "${persistent_paths_json:-[]}" "${systemd_runtime_json:-null}" "${health_check_json:-null}" "$expected_revision" "$external_env_files"
done

# Summary
echo -e "\n${BOLD}--- Summary ---${NC}"
for r in "${results[@]}"; do
  echo -e "  $r"
done
echo ""
echo -e "  ${GREEN}${pass} passed${NC}  ${RED}${fail} failed${NC}  ${YELLOW}${skip} warnings${NC}"

[[ $fail -eq 0 ]] || exit 1
