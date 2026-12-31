# Document index

Every system-level document in this repository, with enough description to tell whether it
answers your question. `AGENTS.md` links here rather than inlining this list, so the list can
grow without adding cost to every session.

Annotations that carry a constraint — not just a location — are preserved here verbatim. Read
the annotation, not only the filename.

## Architecture and conventions

- `docs/architecture.md` — Full system architecture guide (topology, components, security, data flow)
- `docs/fleet-seam-audit-2026-07-26.md` — Bounded source-level audit for grimnir#79 of Ratatoskr→Heimdall alerts, Verdandi events, and the identifiable Munin document consumer; records evidence limits and remaining owner work without claiming live verification
- `docs/full-architecture.md` — Ignored, auto-generated comprehensive doc (run `make docs` or
  `scripts/generate-architecture.sh` on the Pi to regenerate a local snapshot)
- `docs/conventions.md` — Naming, GitHub ownership, service patterns
- `docs/authority.md` — The authority map: which file is the source of truth for what
- `docs/ticket-system-monitoring.md` — How Heimdall watches Plane and ticket-gateway on the M5 (`/health` probe, alerts) and the decision that ticket-system stays outside `services.json` until its deploy script meets the registry contract (GRIM-245)
- `docs/operational-discovery.md` — Stable node/ticket → dated Brokkr hardware evidence → owner-only
  transport lookup, public/private registry projection, freshness and migration failures; grants
  no connection/deployment authority and never scans credentials
- `services.json` — **Single source of truth** for component inventory (names, hosts, ports, systemd
  units). All scripts read from it via `scripts/lib/registry.js`
- `docs/network-operating-model.md` — How the network is operated
- `docs/node-substrate-contract.md` and `docs/adr-007-node-substrate-contract.md` — The node↔substrate
  contract and the ADR behind it; machine-readable schemas in
  `docs/node-substrate-contract-v1.schema.json` and `docs/node-substrate-contract-v2.schema.json`
- `docs/physical-agent-control-contract.md` — Proposed local Stream Deck + Teenage Engineering
  EP–2350 ting console boundary for Codex, Claude Code, and the Pi coding agent: Stream Deck is the
  sole control-event surface, ting is optional PTT-gated analog voice input, consequential work
  remains Hugin-gated, and neither hardware nor voice can answer approvals or increase authority;
  machine-readable closed control/state union in `docs/physical-agent-control-v1.schema.json`,
  canonical owner-reviewed profile envelope in
  `docs/physical-agent-control-profile-v1.schema.json`, and metadata-only volatile voice-draft
  envelope plus no-draft/audio-deleted cancellation evidence in
  `docs/physical-agent-voice-draft-v1.schema.json` and
  `docs/physical-agent-voice-capture-cancellation-v1.schema.json`

## Roles, deployment, and hygiene

- `docs/delivery-mandates.md` — Ownership and migration of the owner-approved bounded delivery
  mandate: portable policy in claude-config, workflow/batches in ship-it, ticket-fleet compatibility,
  adapter boundaries, evidence, activation and reversal, and the standing owner authorizations
  (currently M5 client upgrades on the owner's Mac); does not arm ADR-008 production coverage
- `docs/orchestration-playbook.md` — How one orchestration session routes owner questions across
  parallel sessions: kickoff mandates, one question queue, who acts, permission modes, and other
  harnesses. Grants no authority; sessions act within owner mandates and preserve review,
  permission and release gates after reading untrusted input

- `docs/role-separation.md` — Why the canonical grimnir checkout must not double as a deploy target
  or hugin workspace, and the validate check that alarms on drift (issue #47)
- `docs/worktree-hygiene.md` — Multi-agent worktree/deployment hygiene protocol: stale/dirty/orphaned
  worktree detection, canonical-checkout and deploy-target role violations, non-destructive
  remediation recipes, and how to run the audit (`scripts/worktree-hygiene-audit.sh`, issue #87)
- `docs/claude-capacity-preflight.md` — Deterministic Claude-capacity probe and fallback policy
  (issue #136)
- `docs/plane-roadmap.md` — Plane ticket workflow and Grimnir Roadmap (labels `board:grimnir-roadmap`
  and `component:*`, Plane priority/state), ticket-creation preflight, and roadmap-board ownership
  contract (issue #135; replaced the GitHub Project on 2026-10-28)
- `docs/accounted-at-rest-encryption.md` — GRIM-242 decision brief for encrypting Accounted data at
  rest on the M5 host (options, threat model, execution outline); owner decision pending, grants
  no host or boot-chain change
- `docs/accounted-sent-invoice-evidence.md` — GRIM-238 owner-run, read-only procedure and result
  record for whether Fortnox retains the originally sent invoice PDFs; agents must not execute it
- `docs/github-actions-policy.md` — Central read-only fleet policy for immutable Action pins,
  release provenance, exact upstream runtime evidence, and owner-routed findings (issue #139)
- `docs/github-actions-zero-step-recovery.md` — Read-only classification and owner recovery path for
  GitHub Actions jobs that never reach a workflow step (issue #138)
- `docs/validation-staleness-evidence-2026-07-26.md` — Measured Git sync staleness evidence and the
  boundary between local validation results and current remote state (issue #2)
- `docs/deployment-source-binding.md` — Binding deploys to an explicit worktree + revision, including the registered `owning_repo_deployments` entry points (Mimir search reader)
- `docs/plans/mimir-search-deploy-entrypoint.md` — Specification for the mimir-side `scripts/deploy-search-reader.sh` (arguments, preflight, install, acceptance, idempotency, rollback, marker/SHA binding)
- `docs/systemd-runtime-rendering.md` — How systemd units are rendered at runtime
- `docs/placement-validation.md` — Validating desired placement against explicit Brokkr
  observations; schema in `docs/placement-validation-v1.schema.json`
- `docs/portability-acceptance-harness.md` — Synthetic, public-safe conformance harness for the NAS
  and Hugin portability pilots; a green harness does not claim either pilot ran, and incomplete
  operational evidence cannot promote
- `docs/scheduled-tasks.md` — Scheduled task conventions
- `docs/maintenance-policy-contract.md` — Versioned, intent-only `maintenance-policy`/`maintenance-decision`
  contract for unattended substrate upkeep (selectors, IANA timezone/DST, windows, missed-window/overdue/
  maximum-deferral decision rules, deterministic policy digest); machine schema
  `docs/maintenance-policy-v1.schema.json`, fixtures and validator under
  `tests/fixtures/maintenance-policy` and `tests/scripts/validate-maintenance-policy-contract.mjs`
- `docs/failure-recovery.md` — The autonomous-mutation undo convention: every autonomous mutation
  leaves a reversal recipe (`git_revert`, snapshot, or irreversible plus mitigation) and an audit
  event in a durable sink; Verdandi is optional (issue #46, GRIM-234)

## Learning and improvement loop

- `docs/code-health-contract.md`, `docs/code-health-objective-v1.schema.json`, and
  `docs/code-health-agent-v1.schema.json` — Frozen advisory v1 pilot contract for five bounded
  code-health metrics and agent changeability observations; source ownership, comparable series,
  replay/Close deduplication, unknown populations, lifecycle and pilot budgets. Synthetic fixtures
  and semantic checks run with `make test-code-health`; downstream collection/skills/dashboard
  adoption remains in owning tickets. This contract does not grant mutation authority.
- `docs/astra-instruction-cleanup-2026-09-05.md` — Scope, verification, maintenance, and reversal notes for the September instruction cleanup; includes the Fable debate outcome.
- `docs/observability-and-improvement.md` — Telemetry strategy and self-improvement architecture:
  operational health, task/product evidence, capability evidence, and consequential-mutation
  receipts remain separate; structured metrics precede advisory LLM interpretation, correlation
  uses opaque references rather than copied payloads, and no generic observability service is added
- `docs/operational-observability-contract.md` and
  `docs/operational-observability-v1.schema.json` — Versioned content-blind operational-health and
  trace contract: closed observation states, expected-inventory aggregation, W3C trace correlation,
  deny-by-default serialized attributes, major/minor rollout rules, and operational-telemetry
  retention refs; fixtures under `tests/fixtures/operational-observability/` and validator
  `tests/scripts/validate-operational-observability-contract.mjs`
- `docs/learning-task-contract.md` — Normative Hugin↔M5 learning-evidence seam: field and decision
  owners, privacy/evolution rules, cross-repo fixtures, and measurable definitions of continuous
- `docs/learning-task-contract-v1.schema.json` — Canonical machine-readable v1 union schema; positive
  and adversarial fixtures live under `tests/fixtures/learning-task-contract/`
- `docs/adr-006-learning-improvement-scope.md` — Why v1 improves routes, rosters, prompts, harnesses, and tool
  policy while model-weight training remains a separately gated future program
- `docs/autonomous-improvement-design.md` — Design v0.1 for removing the human approval step from
  the operating loop (owner decision 2026-07-20): reversibility axiom, mechanical promotion
  predicates, verifier-anchored auto-calibration, watchdog/auto-revert, protected lanes, tier ladder
- `docs/adr-008-autonomy-constitution.md` — Normative Level 4/5 autonomy floor: digest-bound
  constitution, `R-exact`/`R-forward` recovery, content-blind domain journal, protected lanes, and
  coverage states. W0.2 is disarmed; Heimdall is read-only and Verdandi is optional projection.
- `docs/adr-009-host-os-updates-and-guarded-reboots.md` — Owner host policy for `huginmunin`,
  `m5`, and `nas`, outside the ADR-008 lane and separate from `maintenance-policy` v1: codename-bound
- `docs/adr-010-safe-turbo-sandbox.md`, `docs/sandbox-profile-v1.schema.json`, and
  `docs/sandbox-agent-guide.md` — Safe Turbo Sandbox architecture (`GRIM-270`) and cross-agent
  quickstart (`GRIM-272`): 100% OSS shared Lima VM + per-project and multi-repo trust-zone
  containers (`sandbox-inference`, `sandbox-platform`, `sandbox-accounted`), loopback `SSH Host`
  integration for Antigravity/Claude/Codex/IDEs/CLIs, central deny-by-default capability manifests
  under `sandboxes/<name>.json`, `agent.keychain-db`-only secrets, HTTP/CONNECT egress allowlist
  proxy (`audit` → `enforce`), and complementary macOS `host-guard.sh`
  unattended-upgrades origins (incl. the Raspberry Pi archive and Ubuntu `-updates`), Pi bootloader
  EEPROM as the only flashed firmware, Brokkr's guarded nightly reboot (workload, package, load,
  terminal, unlock and alert-path guards, latch, post-boot and daily health checks), no agent
  deployment authority, and its specific host audit/reversal contract while Verdandi is stopped.
- `docs/pqc-cbom.md` and `crypto/cbom.yaml` — Public-safe Post-Quantum & Cryptography mini-CBOM
  inventory and policy table (`GRIM-285`): public TLS endpoints, symbolic hosts, signing/identity
  keys, code-scan targets, NIST/root-program deadlines, software version floors, and honest
  `unmeasured` coverage tracking; validated by `make test-pqc-cbom` with an anti-leak guard.
  Advisory/read-only input; grants no autonomous mutation authority.
- `docs/autonomy-constitution-v1.schema.json`, `docs/autonomous-mutation-journal-v1.schema.json`,
  `docs/autonomy-coverage-registry-v1.schema.json`, `docs/autonomy-coverage-registry-v1.json`,
  `docs/autonomy-owner-attestation-registry-v1.schema.json`, and
  `docs/autonomy-owner-attestation-registry-v1.json` — historical W0/W0.1 machine-readable
  constitution, journal shape, disarmed coverage registry, and shared independent
  target/configuration-owner root;
  fixtures/validator under `tests/fixtures/autonomy-contract/` and
  `tests/scripts/validate-autonomy-contract.mjs`.
- `docs/autonomy-constitution-v2.schema.json`, `docs/autonomy-constitution-v2.json`,
  `docs/autonomous-mutation-journal-v2.schema.json`,
  `docs/autonomy-coverage-registry-v2.schema.json`, and
  `docs/autonomy-coverage-registry-v2.json` — current W0.2 contract epoch:
  explicit 300-second apply/readback/verify budget, durable-receipt-anchored
  3600-second watch, 300-second commit grace, and 4200-second total deadline.
  Production coverage remains disarmed; fixtures/validator live under
  `tests/fixtures/autonomy-contract-v2/` and
  `tests/scripts/validate-autonomy-contract-v2.mjs`.
- `docs/autonomy-owner-authorization-v1.schema.json` and
  `docs/autonomy-runtime-narrowing-v1.schema.json` — shared closed envelope
  formats for the independently pinned Ed25519 owner authorization root and
  recovery-worker-only narrowing contract. Their envelope version remains v1
  when bindings select the v2 constitution/coverage epoch. Production remains
  deliberately unconfigured and disarmed until the owner provisions the public
  key and detached signature.
- `docs/autonomy-constitution-v1.json` (historical), `docs/autonomy-owner-authorization-v1.json`,
  `docs/autonomy-recovery-worker-registry-v1.json`, and `docs/autonomy-runtime-narrowing-v1.json`
  — production contract instances; all are intentionally unconfigured/disarmed at W0.1.
- `docs/autonomy-owner-authorization-checkpoint-v1.example.json` — externally protected current
  authorization checkpoint format; this is an example, never a controller-writable authority.
- `docs/autonomy-owner-authorization-v1.schema.json`,
  `docs/autonomy-recovery-worker-registry-v1.schema.json`, and
  `docs/autonomy-runtime-narrowing-v1.schema.json` — closed JSON contracts for the owner root,
  recovery key registry, and monotonic narrowing ledger.
- `docs/autonomy-journal-conformance-v1.md` — historical W1/W2 v1 consumer
  interface; retained for old-attempt recovery only.
- `docs/autonomy-journal-conformance-v2.md` — current interface for every
  ADR-008 owning adapter, including W1/W2/W4, with protected timing and
  fail-closed epoch migration.
- `docs/autonomy-owner-signing-ceremony.md` — owner-run public-key preparation, detached signing,
  protected checkpoint installation, verification, and key-rotation procedure.
- `scripts/prepare-autonomy-owner-authorization-checkpoint.mjs` — public-only canonical checkpoint
  derivation from a signed manifest; it is not a signature verifier or an authority installer.
- `docs/system-roi-ledger.md` — Monthly system ROI ledger template for grimnir#67: every value has
  an explicit provenance and is `unknown`, `estimate`, or `measured`; it does not invent a first
  month, and service/system decisions remain `keep`, `fix`, `cut`, or `revisit` only when reviewed.
  Template: `docs/system-roi-ledger-template.json`. Machine shape:
  `docs/system-roi-ledger-v1.schema.json`; validator:
  `scripts/validate-system-roi-ledger.mjs`.

## Security, trust, and lifecycle

- `docs/credential-inventory.md` — Metadata-only credential registry (`credentials.example.json`) and the
  `scripts/cred-status.py` expiry checker (GRIM-249); holds no secret values and does not rotate anything.
- `docs/runbook-munin-service-principals.md` — Owner-run procedure (HUGIN-418) to move Hugin and
  friction-mcp from the shared legacy Munin bearer to their own scoped `agent` principals, with
  verification and reversal per step; it issues and stores no keys.
- `docs/threat-model.md` — Consolidated threat model (v0.3, reconciled 2026-11-03): assets, trust
  boundaries, adversaries, and a T1–T11 key-threats table mapped to owning tickets; the
  reconciliation preserves source/ticket/live-evidence limits and does not accept risk or authorize
  activation
- `docs/security-review-2026-11-03.md` — Reconciliation evidence note for the threat-model update:
  source, ticket, and live-evidence limits; no risk acceptance or activation authority
- `docs/pqc-crypto-inventory.md` — Estate crypto inventory and PQC/AI-cryptanalysis exposure
  assessment (GOPS-25, 2026-12-03): source-level only, with live SSH/Cloudflare/Tailscale checks left
  as open actions; it records no key material and authorizes no change
- `docs/evaluation-openshell-wag-2026-12-09.md` — Evaluation (GRIM-255) of OpenShell (agent sandbox
  runtime) and the Workload Authorization Grant against Grimnir's confinement and credential gaps:
  measured prover and kernel-probe results, verdicts, and follow-up tickets; it authorizes no install
  or deployment
- `docs/tenant-contract.md` — The minimal agent↔substrate contract any agent must satisfy to act
  through the substrate (Munin access, gateway routing, safety gating, audit emission) plus a cheap
  validation plan
- `docs/tenant-validation-2026-07-04.md` — Evidence note from the first real non-Claude tenant run
  (Codex CLI, grimnir#58): seams A/B/C passed on transport, D blocked, per-tenant identity missing
  everywhere; harness in `scripts/tenant-validation/`
- `docs/interactive-session-posture.md` — Owner decision 2026-11-03: content remains data, not
  authority; reading untrusted input does not require Hugin or a fresh session. Authorized
  owning and orchestration sessions retain the normal review, permission and release gates
- `docs/succession-checklist.md` — Public, non-secret export-and-shutdown checklist for the emergency
  delegate; private-envelope contents stay out of git
- `docs/data-lifecycle.md` — Store-by-store retention, correction, erasure, and backup-expiry map

- `docs/instruction-ab-evidence-2026-07-25.md` — Measured before/after evidence for the
  `AGENTS.md` → `docs/index.md` split (grimnir#143): method, per-run results, the confabulation and
  partial-enumeration findings, and the harness defect found mid-flight. Harness
  `scripts/tests/ab-instructions-eval.sh`, probes under `tests/fixtures/instruction-probes/`.
- `docs/skill-ab-evidence-2026-07-25.md` — Measured skill-description routing evidence
  (grimnir#145): frozen trigger/control probes, token results, sandbox corrections, and limits.
  Harness `scripts/tests/ab-skills-eval.sh`, probes under `tests/fixtures/skill-probes/`.

## Vision and superseded plans

- `docs/vision.md` — **DRAFT v0.2 (2026-06-29), supersedes v0.1.** Direction, not commitments:
  the *why* and the *what-not-to-build*, including the decision rule ("reuse the harness layer;
  build only what touches Memory or Inference-routing"). Companion to `architecture.md`. Read this
  first when a plan and the vision appear to conflict — v0.2 wins.
- `docs/ecosystem-review-plan.md` — Ecosystem review plan, revision 2 (post-debate). Predates
  `vision.md` v0.2, but its core — cross-service contracts (Step 0, grimnir#7) — remains the active
  program. **Where this plan and v0.2 conflict, v0.2 wins.**
- `docs/GRIMNIR_DEVELOPMENT_PLAN.md` — ⛔ **SUPERSEDED by `vision.md` v0.2 (2026-06-29). Do not
  execute this plan.** It proposes deepening Hugin's home-built orchestration layer, exactly what
  the current decision rule caps. Kept for historical context only.

## Roadmap, reviews, and decisions

- `docs/gap-analysis-2026-07-03.md` — Critic-corrected ecosystem gap analysis vs vision v0.2: ranked
  gaps, quick wins, cut list, and corrections log (the source of the 23-ticket fleet program)
- `docs/vision-review-fable-2026-07-09.md` and `docs/vision-review-sol-2026-07-09.md` — Independent
  Fable + Sol vision/priority reviews from 2026-07-09 that preceded the roadmap-now decisions
- `docs/roadmap-now-decision-brief.md` — Index of the adopted "now" decisions: succession (#65),
  GDPR/data lifecycle (#66), system ROI/off-ramp (#67), Skuld revive-or-cut (#69), interactive-session
  trust posture (#70), and the #58 Verdandi blocker
- `docs/verdandi-purpose-reset-2026-07-13.md` — 2026-07-13 purpose-reset evidence note feeding
  verdandi#21 and draft PR verdandi#22; **not authorization to restart Verdandi**
- `docs/verdandi-user-stories-and-product-fit-2026-07-13.md` — 2026-07-13 user-stories and
  product-fit evidence note feeding verdandi#21 and draft PR verdandi#22; **not authorization to
  restart Verdandi**
- `docs/skuld-trial-decision.md` — 28-day evidence record and keep/cut gate for the Skuld briefing
  producer
- `docs/agent-harness-bakeoff-2026-07-08.md` — Evidence note on open-source, model-agnostic agent
  harnesses. Goose and OpenCode both completed M5-backed edit/test loops; OpenCode is the recommended
  first Hugin coding-lane adapter, Goose the general-worker candidate.

## Scripts

| Script | Purpose | Run with |
|--------|---------|----------|
| `scripts/deploy.sh` | Deploy registered services from explicitly bound revisions | `make deploy ARGS="service=/absolute/worktree@FULL_COMMIT_SHA"` |
| `scripts/guarded-deploy.sh` | Bind arbitrary owning-repo deploy commands to an expected worktree + revision | See `docs/deployment-source-binding.md` |
| `scripts/generate-architecture.sh` | Generate deployment snapshot + full-architecture.md; reads `MUNIN_TOKEN` from the environment or `--munin-token-stdin` | `make docs` (Pi only) |
| `scripts/output-audit.py` | Audit owner+AI repository output over a date window | `python3 scripts/output-audit.py` (reads an untracked local identities config; see `scripts/output-audit-identities.example.json`) |
| `scripts/security-scan.sh` | Scan all repos for vulnerabilities and secrets; reads `MUNIN_TOKEN` from the environment or `--munin-token-stdin` | `make security` |
| `scripts/lib/secret-scan.py` | Metadata-only secret detection with immutable, finite synthetic allowlists; Python 3.11+ | Called by `security-scan.sh`; regression gate `make test-security-allowlist` |
| `scripts/lib/scan-source.js` | Fetch one registry-owned upstream commit into temporary Git objects without checkout or stale fallback | Called by `security-scan.sh --source upstream`; regression gate `make test-security-upstream` |
| `scripts/cred-status.py` | Report credential expiry from a metadata-only registry (`credentials.example.json` is the public example); exit 1 when expired, expiring or flagged | `python3 scripts/cred-status.py`; tests via `make test-cred-status` |
| `scripts/cred-expiry-notify.sh` | Scheduled wrapper: runs the expiry checker on the private registry and sends one Telegram alert when something is expiring/expired/invalid; units `systemd/grimnir-cred-expiry.{service,timer}` (daily 07:30, not yet installed) | `CRED_REGISTRY=… scripts/cred-expiry-notify.sh --dry-run`; tests via `make test-cred-expiry-notify` |
| `scripts/rotate-credential.py` | Plan/execute issue-install-verify cutover for one credential; secret only over one pipe, execute needs a TTY and the owner typing the id | `python3 scripts/rotate-credential.py plan --config CFG ID`; tests via `make test-rotate-credential` |
| `scripts/cf-token-issue.py` | Issuer for Cloudflare Access service-token (grace-period rotate) and API-token (roll) rotation; new secret only on piped stdout, bootstrap token from an owner-only file; `check` is the read-only preflight/verify | `python3 scripts/cf-token-issue.py check\|rotate --kind ... --bootstrap-file ABS` (see `docs/credential-inventory.md`) |
| `scripts/install-secret-stdin.py` | Consumer-side install step: write one stdin token into an env line or JSON field atomically (0600, `.prev` kept); never prints the secret | Run over ssh by `rotate-credential.py`; tests via `make test-install-secret-stdin` |
| `scripts/munin-auth-probe.py` | Verify step: one authenticated `tools/list` call to Munin with the installed credential (read from the consumer's own file, never argv); prints only the HTTP status | Run by `rotate-credential.py` verify steps; tests via `make test-munin-auth-probe` |
| `scripts/tests/munin-token-cli.test.sh` | Check environment/stdin precedence and non-disclosing CLI token errors for Munin callers | `make test-munin-token-cli` |
| `scripts/worktree-hygiene-audit.sh` | Read-only audit of stale/dirty/orphaned worktrees, canonical-checkout drift, and deploy-target role violations across owned repos | `scripts/worktree-hygiene-audit.sh` (also wired into `scripts/generate-architecture.sh --validate`); tests via `make test-worktree-hygiene` |
| `scripts/tests/ab-instructions-eval.sh` | A/B a change to the agent-instruction files against a frozen retrieval probe set | `scripts/tests/ab-instructions-eval.sh --before DIR --after DIR` |
| `scripts/tests/ab-rescore.sh` | Recompute A/B verdicts from retained raw streams after a detector fix, instead of re-running the eval | `scripts/tests/ab-rescore.sh RAW_DIR` |
| `scripts/tests/ab-skills-eval.sh` | A/B skill-description routing against frozen trigger, control, and negative probes | Run with isolated before/after skill directories and `--i-understand-global-swap` |
| `tests/scripts/test-doc-index.sh` | Guard: fails when a doc exists but is not indexed here, when a required constraint annotation is dropped, or when a behavioural rule leaves `AGENTS.md` | `make test` |
| `tests/scripts/test-skills-eval-sandbox.sh` | Static guard for empty MCP and denied mutation/dispatch tools; optional live routing probe | `make test-skills-eval-sandbox` |

> OS patching (`setup-host-patching.sh`) and maintenance reports (`maintenance-report.sh`) have moved
> to the `brokkr` repo. Use `make patching` / `make maintenance-os` / `make maintenance-deps` from
> `brokkr/`.
