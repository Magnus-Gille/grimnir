---
name: m5-delegate
description: Use Magnus's 3-layer code-factory pattern and local M5 inference delegation inside Safe Turbo Sandboxes, consulting Munin Memory for live model IDs and flags.
---

# M5 Local Delegation & 3-Layer Code Factory (Sandbox Skill)

Thin, image-baked playbook for all Grimnir Safe Turbo Sandboxes (`GRIM-286`). Keeps stable operating principles in the container image while live model IDs, flags, and measured throughput stay in Munin Memory.

## 1. Live Roster & Flags (Always Read First)

Before choosing a model ID or tuning flags, read the live fleet playbook from **Munin Memory**:
- **Namespace:** `shared/playbooks`
- **Key:** `m5-delegation-and-code-factory`

Do not hardcode stale model names from memory; discover live models via `m5 --profile antigravity models` or `$M5_GATEWAY_URL/v1/models`.

## 2. 3-Layer Code-Factory Pattern

1. **L1 Coordinator (Medium effort):** Owns planning, ticket decomposition, wave dispatch, verification, and PR creation. Keep the main thread short and cheap by delegating heavy work into `run_workflow` (`phase()` + `parallel()`) or short wave sessions.
2. **L2 Local M5 Workers (`vibe` / `m5` / `/v1/chat/completions`):** Execute bounded, well-scoped coding, refactoring, test-writing, or summarization leaves via `$M5_GATEWAY_URL` (`M5_API_KEY`).
   - **Batch by warm model:** Group waves that use the same model to avoid model swaps.
   - **Parallelize safely:** Run 2–3 parallel workers in isolated git worktrees on multi-slot models (`sessions: 4`).
3. **L1 Adversarial PR Review (High/pro, read-only subagent):** Mandatory independent review of the PR diff before merging.

## 3. Sandbox & Measurement Guardrails (ADR-010)

- **No host mutations or deploys:** Sandboxes never SSH to `huginmunin`, `m5`, or `nas`, and never run production deploys or M5 host changes.
- **Honest net accounting:** Measure real net savings with `tokenatlas hybrid` (not raw local gross tokens alone).
- **Clear escalation:** If a delegated leaf fails verification twice or needs security-critical judgment, escalate to L1 rather than looping blindly.
