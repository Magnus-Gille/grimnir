# Documentation Authority Map

> Which source is canonical for each category of fact.
> When facts disagree, the authoritative source wins. All other sources must be updated to match.

## Fact ownership

| Fact type | Authoritative source | Derived by / consumers |
|-----------|---------------------|------------------------|
| **Portable task authority, mutation tiers and bounded mandates** | `claude-config/AGENTS.md` | Harness adapters, repository instructions, skills and task handoffs; no consumer grants wider authority |
| **Delivery procedure, independent-review defaults and batch coordination** | `claude-skills/ship-it/SKILL.md` and its references | `ticket-fleet` compatibility entry, private deploy/submit-task adapters, Grimnir orchestration |
| **Installed instruction/skill exposure** | `claude-config` bootstrap and link manifest | Host-local links; automatic sync is an activation trigger, not deployment evidence |
| **Repository checks, acceptance and deployment mechanics** | Owning repository `AGENTS.md` and executable contracts | `ship-it`, CI and Hugin; global trust and protected-action floors still apply |
| **Port assignments** | `services.json` | `generate-architecture.sh`, `deploy.sh`, `security-scan.sh`, `docs/architecture.md` |
| **SSH transport and consumer-health hostnames** | Owner-only operational map bound to `services.json` intent (`docs/operational-discovery.md`) | `deploy.sh`, `generate-architecture.sh`, `docs/architecture.md` |
| **Desired targets/runtime state, systemd units & timer semantics; private deploy paths** | `services.json` owns intent; owner-only map owns operational path values | `deploy.sh`, `generate-architecture.sh` |
| **Systemd unit structure / templates** | Owning component repo | `deploy.sh` installs install-ready units byte-for-byte or renders the bounded registry placeholders |
| **Host systemd runtime identity, home, deploy target, private-environment paths and exact external sandbox dependencies** | Owner-only operational map; bounded structure in `services.json` | `deploy.sh`, `render-systemd-units.sh` |
| **Persistent/runtime paths and component-specific rsync exclusions** | `services.json` owns preservation structure/relative exclusions; owner-only map owns absolute paths | `deploy.sh`, registry validation |
| **Global rsync safety exclusions** (`.env`, `.git`, dependencies, tests, deploy marker) | `scripts/deploy.sh` | deploy persistence tests |
| **Deployment source identity** (expected worktree + immutable revision) | `scripts/lib/deploy-source.sh` | deploy source-revision tests |
| **Component inventory** | `services.json` | all scripts, `docs/conventions.md` (references it) |
| **Owning-repository deploy entry points (command, target node, revision argument, release root, marker, loopback port, units, coupled client state)** | `services.json` `owning_repo_deployments` owns intent; the owner-only map supplies release/marker/state paths | `/deploy`, `scripts/lib/validate-registry.js`; execution only through `scripts/guarded-deploy.sh` |
| **Owning-repository deploy procedure (preflight, install, acceptance, rollback internals)** | Owning repository (for example `mimir` `scripts/deploy-search-reader.sh`) | Grimnir records the entry point and binds source identity only |
| **Repo names / GitHub ownership / canonical local checkout mapping** | `services.json` (`components[].repo` plus `repository_authority`) | `docs/conventions.md`, worktree-hygiene audit |
| **Service patterns / conventions** | `docs/conventions.md` | per-repo CLAUDE.md |
| **Component roles (short)** | `docs/conventions.md` | `docs/architecture.md`, generator |
| **System design philosophy / rationale** | `docs/architecture.md` | per-repo CLAUDE.md (may reference) |
| **Component design rationale** | Per-repo `AGENTS.md` (legacy `CLAUDE.md` until migrated) | `docs/architecture.md` (may summarize), generator (inlines) |
| **Live deployment state** | `generate-architecture.sh` output | Skuld, Heimdall |
| **Project status / roadmap** | Munin `projects/*/status` | Skuld briefing, workbench |
| **Cross-component data flow** | `docs/architecture.md` | generator (may diagram) |
| **Learning-task seam, field/decision ownership & compatibility rules** | `docs/learning-task-contract.md` plus `docs/learning-task-contract-v1.schema.json` | Hugin and `gille-inference` producer/consumer schemas and fixtures |
| **Self-improvement mechanism state & delivery sequence** | `docs/observability-and-improvement.md` | `docs/architecture.md`, component plans and Roadmap issues |
| **Operational health record shape, authority-kind expected-slot derivation, consumer-owned freshness caps, trace privacy allowlist, and major/minor rollout rules** | `docs/operational-observability-contract.md` plus `docs/operational-observability-v1.schema.json` | Heimdall/Brokkr projections and producer-owned operational emitters |
| **Code-health metrics, agent changeability rubric, pilot comparability and source ownership** | `docs/code-health-contract.md`, `docs/code-health-objective-v1.schema.json`, `docs/code-health-agent-v1.schema.json` and their semantic validators | Product repos emit objective facts; skills emit observations; Hugin adds its own lifecycle only; Munin persists subjective evidence; Heimdall derives history/display. No capability verdict or mutation authority. |
| **Autonomy floors, protected lanes, recovery admission and Level 4/5 coverage** | `docs/adr-008-autonomy-constitution.md` plus the v2 constitution/journal schemas and v2 coverage registry; v1 constitution/journal/coverage artifacts are historical-attempt recovery only, while the shared authorization/attestation/recovery envelope formats remain v1 | Owning executors; Heimdall may observe only |
| **Improvement scope (routing/configuration vs model weights)** | `docs/adr-006-learning-improvement-scope.md` | learning docs, Hugin and `gille-inference` |
| **Hugin task/product facts** | Hugin's versioned task, result, receipt and experiment schemas | LearningTaskContract projection, Heimdall |
| **M5 exposure, served-model, capability & micro-routing facts** | `gille-inference` versioned schemas and ledger | LearningTaskContract projection, Hugin, Heimdall |
| **Physical control intent/state, voice-draft, and capture-cancellation metadata envelopes, profile/target digest procedures, closed actions, and safety semantics** | `docs/physical-agent-control-contract.md`, `docs/physical-agent-control-v1.schema.json`, `docs/physical-agent-control-profile-v1.schema.json`, `docs/physical-agent-voice-draft-v1.schema.json`, and `docs/physical-agent-voice-capture-cancellation-v1.schema.json` | Local console adapter and Codex/Claude Code/Pi adapters |
| **Physical device mapping, local profile content, debounce, IPC, active profile selection, CoreAudio binding, volatile voice content, local STT, and binding keys** | Owning local console-adapter repository | Stream Deck control adapter and EP–2350 analog capture path |
| **Physical-control native session identity, action execution, and runtime/workflow truth** | Owning Codex, Claude Code, or Pi adapter plus its native harness | Derived display projection |
| **Physical-control consequential task admission, execution, result, and idempotency** | Hugin's versioned task contracts | Local control adapter and derived display projection |
| **Physical-control mutation outcome and audit evidence** | Existing owning mutation boundary | Hugin/Heimdall presentation; never the hardware event |
| **Desired node topology, workload placement and cross-component substrate policy** | `services.json` and [ADR-007](adr-007-node-substrate-contract.md) | Brokkr planning, workload contracts, Heimdall presentation |
| **Observed node capability, location/network/storage realization and substrate reconciliation evidence** | Brokkr's versioned observation/evidence contract | Grimnir drift view, component preflight, Heimdall presentation |
| **Workload requirements, drain/verify hooks, service-data migration and workload rollback** | Owning component repository's versioned contract | Brokkr lifecycle adapter, Grimnir planning, Heimdall presentation |
| **Node/workload reconciliation lifecycle result** | Brokkr for substrate steps; owning component for workload hooks | Grimnir promotion decision, Heimdall presentation |
| **Desired-vs-observed placement drift view** | Grimnir's read-only validator over `services.json` plus explicit Brokkr evidence | Brokkr planning, Heimdall presentation |
| **Desired unattended-maintenance policy (schedule, timezone/DST, missed-window/overdue/deferral rules, allowed update classes/sources, reboot/failure limits) and its deterministic digest** | `docs/maintenance-policy-contract.md` plus `docs/maintenance-policy-v1.schema.json` | Brokkr scheduling/execution, Grimnir planning, Heimdall presentation |
| **Host-native OS update origins, Raspberry Pi EEPROM application and the guarded-reboot job on the approved hosts (`huginmunin`, `m5`, `nas`) — a separate owner host policy that `maintenance-policy` v1 does not express and does not widen** | [ADR-009](adr-009-host-os-updates-and-guarded-reboots.md) (owner decision); deployment only under the existing exact-revision or bounded-release authorization | Brokkr implementation and deploy, Grimnir planning, Heimdall presentation |
| **Maintenance decision-effect projection (bound to a policy digest and explicit Brokkr evidence)** | Brokkr or an execution controller, per `docs/maintenance-policy-contract.md`'s decision-effect rules | Grimnir planning, Heimdall presentation |
| **Norse naming / mythology mapping** | `docs/conventions.md` | all docs |

## Rules

1. **Single writer per fact.** Each fact type has exactly one authoritative source. Other documents may restate the fact for readability, but the authoritative source is what gets updated first.

2. **Scripts read the registry views, never hardcode.** Public `services.json` owns stable identities and intended policy. `scripts/lib/registry.js` exposes public projections by default and explicitly materializes operational hosts/paths from the owner-only map for deploy/validation. Missing or stale mappings fail closed; reserved public examples are never fallback targets. Hardcoded service lists remain bugs. See `docs/operational-discovery.md`.

3. **Restatements must cite.** Ports and stable targets restated in `docs/architecture.md` derive from `services.json`; operational locators derive from the owner-only map. Service conventions derive from `docs/conventions.md`. Resolve discrepancies using the fact ownership table.

4. **Munin is live state, not architecture.** Munin project statuses reflect current work and blockers. They are not authoritative for system design, ports, or conventions.

5. **Per-repo AGENTS.md owns component-level detail.** If `docs/architecture.md` and a component's `AGENTS.md` (or unmigrated `CLAUDE.md`) disagree on how that component works, the component's canonical instruction file wins (it's closer to the code).

6. **Persistent paths mean runtime data, not globally protected deploy metadata.** Each
   rsync-deployed component declares its mutable runtime/data locations in `persistent_paths`.
   Component-specific in-target locations require a matching `rsync_excludes` entry. The deploy
   script separately preserves `.env` for every rsync component as global credential policy, so a
   component with `persistent_paths: []` does not imply that its in-target `.env` may be deleted.

7. **Deployment markers certify acceptance, not merely copied files.** `deploy.sh` captures the
   prior valid SHA and removes the marker before the first rsync/git-pull tree mutation. Dependency,
   unit-refresh, restart, or health failure leaves the target markerless/unknown until a verified
   rollback or redeploy writes a new accepted SHA.

8. **Timers are controller state, not just unit files.** After daemon reload, deploys enable and
   restart every declared timer. Timers default to recurring and must expose a concrete next trigger
   before acceptance. A timer whose only trigger is legitimately single-fire, such as a lone
   `OnBootSec`, must be declared with `timer_semantics: "one-shot"` in `services.json`.

9. **Unit rendering is explicit and bounded.** The owning component repo owns unit structure.
   Components without `systemd_runtime` remain install-ready artifacts: central deploy selects
   `systemd/{unit}` before root `{unit}` and installs the selected bytes. Opted-in components may
   use only the host placeholders defined in
   [`systemd-runtime-rendering.md`](systemd-runtime-rendering.md); the renderer validates runtime
   identity and every relevant path before restart. Unknown active placeholders always fail.
   Private values remain in required, host-owned environment files.

10. **The learning contract assigns authority; it does not centralize evidence.** Hugin owns its
    task/execution/product/correction and prompt/harness-experiment facts. `gille-inference` owns
    direct gateway-origin identity plus M5 exposure, effective serving identity, capability
    evidence, and micro-routing facts. A copy in Munin, Heimdall, or another repo remains derived
    and cannot fabricate the producer's verdict.

11. **Cross-repo contract changes are two-consumer changes.** A LearningTaskContract change is not
    complete until immutable synthetic fixtures pass in both Hugin and `gille-inference` and both
    owners review it. Unknown or incompatible decision-driving semantics fail closed.

12. **Runtime and deployment applicability are separate registry facts.**
    `desired_runtime_state` is `active`, `stopped`, or `not-applicable` (an omitted value defaults
    to strict `active` for compatibility). Active components require active declared units and
    successful HTTP health when a port is declared. Stopped components require cleanly inactive
    units and are not HTTP-probed; active or failed units are drift. Not-applicable components
    declare neither units nor a health port. Independently, only `deploy: true` components have a
    meaningful `.deployed-commit` marker. A `deploy: false` platform peer such as Brokkr can still
    have active timers, but marker validation is skipped.
    Node `status` is `active`, `powered-off` (inactive by owner choice, not failed or missing) or
    `retired`; the validator rejects other values and rejects an `active` component hosted on a
    `powered-off` or `retired` node, including by `target_node_id` and for
    `owning_repo_deployments` (GRIM-204). `powered-off` removes the node from Heimdall's fleet view
    and Brokkr's OS report (Heimdall already skips non-`active` nodes); only the owner switches a
    node back to `active`.

13. **Desired, observed, required and lifecycle-result facts never overwrite each other.**
    `services.json` says what topology and placement are intended; it does not prove a host can
    currently realize them. Brokkr observations say what was evidenced on a node; they do not
    rewrite intent. Component requirements and hooks define application behaviour; Brokkr does
    not absorb them. A lifecycle result records one attempt and is neither desired state nor an
    observation. See [ADR-007](adr-007-node-substrate-contract.md).

14. **Decision-driving uncertainty fails closed.** Missing, stale, malformed or incompatible
    observed evidence, a required Brokkr preflight, or a required workload hook is `unknown` or
    `blocked`, never an inferred success. Heimdall can transport and present evidence but is not
    a topology authority. Private network identity, Wi-Fi details, credentials and live locators
    remain in owner-only overlays; public shared schemas use safe examples.

15. **Mutating hooks are attempt-bound and compensated.** Read-only preflight is distinct from
    drain, apply, rollback and other mutating lifecycle actions. Their invocations and results bind
    to the exact plan, desired revision, observations, deadline and idempotency key. A failed,
    timed-out or partial mutation must restore and verify its declared baseline before another
    attempt; old evidence cannot be replayed to promote a new plan.

16. **Substrate partial failure is Brokkr-owned rollback.** A failed, timed-out or partially
    applied network, storage or location action restores and verifies its recorded substrate
    pre-state before workload compensation or retry. Incomplete substrate rollback is terminally
    blocked; a later attempt cannot relabel it as fresh work.

17. **Placement validation has no implicit observer.** The registry supplies only declared
    `node_id`, `workload_id`, target and immutable owner-contract provenance/digest references.
    A placement view must take a versioned, canonically digest-bound Brokkr observation as
    explicit input and must never query a host or infer deployed, running, healthy, or capable
    state from configuration. Missing, stale, malformed, unsupported, unreferenced, extra, or
    incompatible evidence is drift/unknown and fails closed.

18. **A maintenance policy is intent, never a live probe, credential, private locator, shell
    command, or configuration content.** It neither proves eligibility nor authorizes mutation
    without fresh Brokkr observations and the execution controller's own safety gates. A
    `maintenance-decision` touches evidence only by an opaque `evidence_id`/`digest` reference,
    exactly like `node-substrate`'s `lifecycle-result.observation_evidence_id`. An unresolvable
    IANA timezone, an ambiguous/nonexistent local time paired with a `fail_closed` (or, for a
    nonexistent time, `skip_occurrence`) DST policy, an unknown field, an invalid duration, or an
    unsafe update class/source all fail closed. See
    [`docs/maintenance-policy-contract.md`](maintenance-policy-contract.md).

19. **Physical control is an input seam, never identity or authority.** Grimnir owns the closed
    envelope and safety semantics; the local adapter owns device/profile interpretation; each
    harness owns native session truth; and Hugin owns consequential task admission. An expired,
    replayed, unknown-profile, unowned-target, or authority-increasing intent fails closed.
    Derived display state cannot certify completion or mutation. Hardware may open an approval in
    its owning client but cannot answer it.

## Validation

The generator should warn on discrepancies it can detect:
- Port, host, and repository columns in `docs/architecture.md`'s component overview vs
  networked components in `services.json` (via `test-architecture-component-table.sh`; duplicate
  matching rows fail, while extra curated rows such as the non-registry M5 gateway remain allowed)
- Port in `services.json` vs port in component's source code / env config
- Systemd units in `services.json` vs units actually present on the host
- Component repos in `services.json` vs directories in `~/repos/`
- Materialized private deploy path vs WorkingDirectory / EnvironmentFile paths in unit files
- Git-pull checkout HEAD vs the exact live `origin/main` SHA (an unreachable origin is never current)
- Missing, symlinked, or malformed rsync deployment markers

The standalone worktree-hygiene audit additionally warns when a canonical
local checkout's `origin` disagrees with the GitHub repository identity in
`services.json.repository_authority`, including archived predecessors.

Canonical checkout names always equal their declared repository names. For
example, Heimdall's canonical checkout is `heimdall` and is checked against
`Magnus-Gille/heimdall`. Host-local archive layouts must not rewrite that
global contract: preserve an archive in a separately named directory and make
the local move explicitly, outside this read-only audit.

## Document boundary: `architecture.md` vs `snapshot.md`

The generator assembles `full-architecture.md` from two sources. This table defines what belongs where.

| Fact domain | Owned by | Examples |
|-------------|----------|----------|
| System topology, hardware, network model | `architecture.md` | Stable node/workload IDs, intended roles, port assignments, architecture diagram |
| Component roles, design rationale | `architecture.md` | What Munin does, why Hugin is single-threaded, security model |
| Deployment patterns, access matrix | `architecture.md` | How deploys work, which env can access which service |
| Tech stack, conventions | `architecture.md` | Node.js version, SQLite choice, systemd for scheduling |
| Roadmap, design philosophy | `architecture.md` | "What's Next", north star, debate process |
| GitHub ownership, naming | `architecture.md` (derived from `conventions.md`) | Repo names, org accounts |
| **Service runtime state** | `snapshot.md` | systemd active/inactive, PID, memory, uptime |
| **Health check results** | `snapshot.md` | HTTP status codes from `/health` endpoints |
| **Git version per repo** | `snapshot.md` | Current commit hash, branch, dirty status |
| **Munin project statuses** | `snapshot.md` | Current phase, blockers, recent activity (from Munin) |
| **Dependency inventory** | `snapshot.md` (optional appendix) | npm packages across all repos |

**Rules:**
1. `snapshot.md` must never contain roles, ports, or topology — those are architecture facts.
2. `architecture.md` must never contain timestamped operational state.
3. The generator reads `architecture.md` as-is and appends `snapshot.md`. No parsing, no splicing, no placeholders.
4. If a fact could go in either place, it belongs in `architecture.md` (stable wins).

## Change protocol

When a fact changes (e.g., a service moves to a new port):

1. Update the authoritative source first (`services.json` for intended ports/placement/units, the owner-only map for operational targets/paths, `conventions.md` for patterns/naming). Reconcile and rebind the map when public registry bytes change; never copy private values back into Git.
2. Update all derived sources (or note them for the next session)
3. No script should need updating — they all read from `services.json` via `scripts/lib/registry.js`

## Delivery mandate boundary

See [delivery-mandates.md](delivery-mandates.md) for the system integration and migration
record. The portable policy is owned by `claude-config/AGENTS.md`; this map does not create
another authorization mechanism. Existing ADR-008 signed-controller contracts and disarmed
production coverage remain unchanged.

## Hardware and operator discovery

A routed hardware/evaluation task carries a stable node ID and a safe evidence reference.
`services.json` establishes intended identity; dated Brokkr evidence establishes observed model
and capacity; the named owner-only map establishes configured operator transport. Follow
[operational-discovery.md](operational-discovery.md) before asking the owner or selecting a host.
Munin stores retrieval pointers, not a competing topology or private address inventory.
