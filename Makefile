.PHONY: test-pqc-cbom test-sandbox test-munin-auth-probe test-install-secret-stdin test-rotate-credential test-cf-token-issue test-operational-registry test-code-health docs clean security security-dry deploy test-autonomy-contract test-autonomy-contract-v2 test-autonomy-contract-doc test-autonomy-owner-authorization test-security-skip test-security-allowlist test-security-delta test-security-completeness test-security-upstream test-security-namespace test-security-env-token test-security-service-contract test-munin-token-cli test-munin-rpc test-registry-smoke test-placement-validation test-portability-acceptance test-deploy-source-revision test-deploy-persistent-paths test-deploy-systemd-render test-deploy-unit-target-guard test-deploy-boot-enable test-deploy-local-build test-failure-recovery-doc test-cross-service-contract-doc test-fleet-seam-audit-2026-07-26 test-learning-task-contract-doc test-node-substrate-contract test-network-operating-model test-node-substrate-contract-doc test-maintenance-policy-contract test-maintenance-policy-contract-doc test-operational-observability-contract test-operational-observability-contract-doc test-physical-agent-control test-physical-agent-control-doc test-system-roi-ledger test-registry-checkout test-systemd-status test-runtime-state test-worktree-hygiene test-validate-exit test-validation-evidence test-claude-capacity-preflight test-github-project-preflight test-github-actions-policy test-github-actions-zero-step-preflight test-validation-staleness-evidence-doc test-doc-index test-cred-status test-cred-expiry-notify test-rotate-credential test-cf-token-issue test-install-secret-stdin test-munin-auth-probe test-architecture-component-table test-architecture-component-table-regression test-instruction-eval-sandbox test-skills-eval-sandbox test-telemetry-strategy-doc test

docs: ## Generate full architecture document
	@./scripts/generate-architecture.sh

security: ## Run security scan across all Grimnir repos
	@./scripts/security-scan.sh

security-dry: ## Run security scan (dry run, no Munin writes)
	@./scripts/security-scan.sh --dry-run

deploy: ## Deploy bound sources (ARGS="service=/absolute/worktree@FULL_COMMIT_SHA [...]")
	@./scripts/deploy.sh $(ARGS)

test-security-skip: ## Integration regression: scan test files and honor committed exceptions (GRIM-233)
	@bash tests/scripts/test-security-scan-skip.sh

test-security-allowlist: ## Integration tests for committed secret allowlist policy (GRIM-233)
	@bash scripts/tests/security-scan-allowlist.test.sh

test-security-delta: ## Unit tests for the scan_escalated/parse_prev_counts helpers
	@bash scripts/tests/security-scan-delta.test.sh

test-security-completeness: ## Fail closed when npm audit or repository coverage is incomplete
	@bash scripts/tests/security-scan-completeness.test.sh

test-security-upstream: ## Scan captured upstream commits without local checkout fallback (GRIM-222)
	@bash scripts/tests/security-scan-upstream.test.sh

test-security-namespace: ## Keep security scan writes in canonical Munin namespaces (issue #98)
	@bash scripts/tests/security-scan-namespace.test.sh

test-security-env-token: ## Honour MUNIN_TOKEN from the unit's EnvironmentFile (grimnir#206)
	@bash scripts/tests/security-scan-env-token.test.sh

test-munin-token-cli: ## Keep manual Munin token values off command lines
	@bash scripts/tests/munin-token-cli.test.sh

test-security-service-contract: ## Keep scheduled scanner credentials private and explicit
	@bash scripts/tests/security-scan-service-contract.test.sh

test-cred-status: ## Validate credential registry and expiry checker (GRIM-249)
	@bash scripts/tests/cred-status.test.sh

test-cred-expiry-notify: ## Scheduled credential-expiry alert (GRIM-249)
	@bash scripts/tests/cred-expiry-notify.test.sh

test-rotate-credential: ## Hermetic tests for the credential cutover orchestrator (GRIM-249)
	@python3 -B -I scripts/tests/rotate-credential.test.py

test-cf-token-issue: ## Hermetic tests for the Cloudflare token issuer (GRIM-266)
	@python3 -B -I scripts/tests/cf-token-issue.test.py

test-install-secret-stdin: ## Hermetic tests for the consumer-side secret installer (GRIM-249)
	@python3 -B -I scripts/tests/install-secret-stdin.test.py

test-munin-auth-probe: ## Hermetic tests for the authenticated Munin verify probe (GRIM-249)
	@python3 -B -I scripts/tests/munin-auth-probe.test.py

test-munin-rpc: ## Reject HTTP, JSON-RPC, and MCP tool errors from scheduled writes
	@bash scripts/tests/munin-rpc.test.sh

test-registry-smoke: ## Schema/consistency smoke check for services.json (issue #48)
	@bash scripts/tests/registry-smoke.test.sh

test-placement-validation: ## Compare declared placement with explicit Brokkr evidence (issue #103)
	@node tests/scripts/validate-placement.test.mjs

test-portability-acceptance: ## Validate evidence-honest NAS and Hugin portability pilots (issue #104)
	@node tests/scripts/validate-portability-acceptance.mjs

test-deploy-source-revision: ## Bind every deploy source to an explicit immutable revision (issue #114)
	@bash scripts/tests/deploy-source-revision.test.sh

test-deploy-persistent-paths: ## Fail closed before rsync can delete an in-target runtime path
	@bash scripts/tests/deploy-persistent-paths.test.sh

test-deploy-systemd-render: ## Render and preflight host-specific systemd runtime identity (issue #107)
	@bash scripts/tests/deploy-systemd-render.test.sh

test-deploy-unit-target-guard: ## Fail closed before restart when a unit's WorkingDirectory/EnvironmentFile contradicts deploy_path (issue #146)
	@bash scripts/tests/deploy-unit-target-guard.test.sh

test-deploy-boot-enable: ## Honor explicit boot-enable policy for system services on clean installs (issue #194)
	@bash scripts/tests/deploy-boot-enable.test.sh

test-deploy-local-build: ## Keep local npm lifecycle scripts separate from remote production installs (issue #208)
	@bash scripts/tests/deploy-local-build.test.sh

test-failure-recovery-doc: ## Regression test: assert docs/failure-recovery.md defines the undo convention (issue #46)
	@bash tests/scripts/test-failure-recovery-doc.sh

test-cross-service-contract-doc: ## Regression test: retain named cross-service contract owners and migration rules (issue #7)
	@bash tests/scripts/test-cross-service-contract-doc.sh

test-fleet-seam-audit-2026-07-26: ## Regression test: retain bounded evidence record for issue #79
	@bash tests/scripts/test-fleet-seam-audit-2026-07-26.sh

test-learning-task-contract-doc: ## Regression test: assert the learning seam and improvement-scope contract (issue #86)
	@bash tests/scripts/test-learning-task-contract-doc.sh

test-node-substrate-contract-doc: ## Regression test: assert the Node/Substrate authority boundary (issue #101)
	@bash tests/scripts/test-node-substrate-contract-doc.sh

test-node-substrate-contract: ## Validate the node/substrate v1/v2 schemas and hermetic fixtures (issue #102)
	@node tests/scripts/validate-node-substrate-contract.mjs

test-maintenance-policy-contract: ## Validate the maintenance-policy v1 schema, DST/digest/decision fixtures (issue #134)
	@node tests/scripts/validate-maintenance-policy-contract.mjs

test-maintenance-policy-contract-doc: ## Regression test: assert the maintenance-policy intent/DST/digest contract (issue #134)
	@bash tests/scripts/test-maintenance-policy-contract-doc.sh

test-physical-agent-control: ## Validate Stream Deck controls and EP-2350 voice draft/cancellation metadata (issue #179)
	@node tests/scripts/validate-physical-agent-control.mjs

test-physical-agent-control-doc: ## Preserve the physical-control authority and safety boundary (issue #179)
	@bash tests/scripts/test-physical-agent-control-doc.sh

test-operational-observability-contract: ## Validate the operational-observability v1 schema, privacy allowlist, and fail-closed aggregate fixtures (issue #183)
	@node tests/scripts/validate-operational-observability-contract.mjs

test-operational-observability-contract-doc: ## Regression test: assert the operational-observability boundary, inventory, and privacy rules (issue #183)
	@bash tests/scripts/test-operational-observability-contract-doc.sh

test-system-roi-ledger: ## Validate evidence status and provenance in the monthly system ROI ledger (issue #67)
	@node tests/scripts/test-system-roi-ledger.mjs

test-network-operating-model: ## Regression test: assert the NAS/control network operating policy (issue #12)
	@bash scripts/tests/network-operating-model.test.sh

test-registry-checkout: ## Unit tests for the registry-checkout integrity helpers (issue #47)
	@bash scripts/tests/registry-checkout.test.sh

test-systemd-status: ## Scope-aware local/remote systemd status checks (issue #63)
	@bash scripts/tests/systemd-status.test.sh

test-runtime-state: ## Desired runtime and deployment-state validation (issue #109)
	@bash scripts/tests/runtime-state.test.sh

test-worktree-hygiene: ## Unit + fixture tests for the worktree/deploy hygiene audit (issue #87)
	@bash scripts/tests/worktree-hygiene.test.sh

test-github-actions-policy: ## Enforce immutable Action pins, provenance, and approved runtimes (issue #139)
	@node tests/scripts/test-github-actions-policy.mjs

test-claude-capacity-preflight: ## Classify cheap Claude probe failures and preserve deterministic fallback (issue #136)
	@bash scripts/tests/claude-capacity-preflight.test.sh

test-github-project-preflight: ## Plane ticket creation and readiness classification via tix (issue #135, Plane cutover)
	@bash scripts/tests/github-project-preflight.test.sh

test-github-actions-zero-step-preflight: ## Distinguish runner startup failures from workflow-step failures (issue #138)
	@bash scripts/tests/github-actions-zero-step-preflight.test.sh

test-validate-exit: ## Unit tests for the audit exit-status contract (findings vs. audit failure)
	@bash scripts/tests/validate-exit.test.sh

test-validation-evidence: ## Immutable per-run validator evidence and trigger contract (issue #159)
	@bash scripts/tests/validation-evidence.test.sh

test-doc-index: ## Guard progressive-disclosure index completeness and retained constraints (issue #143)
	@bash tests/scripts/test-doc-index.sh

test-architecture-component-table: ## Keep the architecture overview's registry-derived facts current (issue #5)
	@bash tests/scripts/test-architecture-component-table.sh

test-architecture-component-table-regression: ## Keep the architecture overview guard fail-closed (issue #5)
	@bash tests/scripts/test-architecture-component-table-regression.sh

test-instruction-eval-sandbox: ## Pin the read-only Claude evaluator sandbox (issue #143)
	@bash tests/scripts/test-instruction-eval-sandbox.sh

test-validation-staleness-evidence-doc: ## Preserve the evidence boundary for Git sync cadence (issue #2)
	@bash tests/scripts/test-validation-staleness-evidence-doc.sh

test-skills-eval-sandbox: ## Pin the skill-description evaluator sandbox (issue #145)
	@bash tests/scripts/test-skills-eval-sandbox.sh

test-telemetry-strategy-doc: ## Preserve the telemetry boundary and legacy journal-analysis retirement path (issue #6)
	@bash tests/scripts/test-telemetry-strategy-doc.sh

test-autonomy-contract: ## Validate the W0 autonomy constitution, journal, registry and fixtures (issue #170)
	@node tests/scripts/validate-autonomy-contract.mjs

test-autonomy-contract-v2: ## Validate the reachable W0.2 timing epoch while preserving v1 (issue #174)
	@node tests/scripts/validate-autonomy-contract-v2.mjs

test-autonomy-contract-doc: ## Preserve W0 autonomy-contract documentation boundaries (issue #170)
	@bash tests/scripts/test-autonomy-contract-doc.sh

test-autonomy-owner-authorization: ## Verify the owner-pinned Ed25519 authorization root (issue #172)
	@bash tests/scripts/test-autonomy-owner-authorization.sh

test: test-pqc-cbom test-sandbox test-operational-registry test-code-health test-autonomy-contract test-autonomy-contract-v2 test-autonomy-contract-doc test-autonomy-owner-authorization test-security-skip test-security-allowlist test-security-delta test-security-completeness test-security-upstream test-security-namespace test-security-env-token test-security-service-contract test-munin-token-cli test-munin-rpc test-registry-smoke test-placement-validation test-portability-acceptance test-deploy-source-revision test-deploy-persistent-paths test-deploy-systemd-render test-deploy-unit-target-guard test-deploy-boot-enable test-deploy-local-build test-failure-recovery-doc test-cross-service-contract-doc test-fleet-seam-audit-2026-07-26 test-learning-task-contract-doc test-node-substrate-contract test-network-operating-model test-node-substrate-contract-doc test-maintenance-policy-contract test-maintenance-policy-contract-doc test-operational-observability-contract test-operational-observability-contract-doc test-physical-agent-control test-physical-agent-control-doc test-system-roi-ledger test-registry-checkout test-systemd-status test-runtime-state test-worktree-hygiene test-validate-exit test-validation-evidence test-claude-capacity-preflight test-github-project-preflight test-github-actions-policy test-github-actions-zero-step-preflight test-validation-staleness-evidence-doc test-doc-index test-cred-status test-cred-expiry-notify test-rotate-credential test-cf-token-issue test-install-secret-stdin test-munin-auth-probe test-architecture-component-table test-architecture-component-table-regression test-instruction-eval-sandbox test-skills-eval-sandbox test-telemetry-strategy-doc ## Run all test suites

clean: ## Remove generated docs
	rm -f docs/snapshot.md docs/full-architecture.md

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-15s\033[0m %s\n", $$1, $$2}'

test-code-health: ## Validate the advisory code-health and agent evidence contract (issue #211)
	@node tests/scripts/test-code-health-schema.mjs
	@node tests/scripts/test-code-health-policy.mjs
	@node tests/scripts/validate-code-health-objective.mjs
	@node tests/scripts/validate-code-health-agent.mjs
	@node tests/scripts/test-code-health-producer.mjs

test-operational-registry: ## Keep public identities separate from private operational mappings (GRIM-216)
	@node --test scripts/tests/operational-registry.test.js scripts/tests/operational-public-registry.test.js

test-sandbox: ## Validate Safe Turbo Sandbox profiles, egress proxy, launcher, and host-guard (GRIM-270)
	@node tests/scripts/test-sandbox.mjs

test-pqc-cbom: ## Validate public-safe Post-Quantum & Cryptography mini-CBOM inventory and policy (GRIM-285)
	@node tests/scripts/validate-pqc-cbom.mjs
