# ADR-010: Safe Turbo Sandbox (Capability-Based Container/VM Isolation on macOS)

- **Status:** Accepted (owner decision 2026-12-30, `GRIM-270`)
- **Owner:** Magnus Gille
- **Scope:** Local macOS workstation (`grimnir` policy, launcher, and central per-repo profiles; Pilot #1: `gille-inference:code`)

## Context

Running AI coding agents in Turbo / auto-approve mode on the owner's primary macOS account removes interactive approval friction, but exposes the full blast radius of the login session — including `~/Library/Keychains/login.keychain-db`, `~/.ssh`, personal documents, and unrelated repositories. An earlier Turbo-mode incident deleted/overwrote entries in `login.keychain-db`.

We want fast, multi-project Turbo execution across all Grimnir repositories without granting physical access to personal credentials, unrelated repos, or host-wide destructive actions.

## Decision

1. **100% Open-Source Runtime (Model A — Shared Lima VM + Container per Project):**
   - Use **Lima** (CNCF, Apache-2.0) running Apple `Virtualization.framework` (`vz`) + `VirtioFS` + `containerd`/`nerdctl`.
   - One lightweight shared Lima VM (`grimnir-sandbox-host`) runs in the background and hosts **one isolated Linux container per active project/profile**. This keeps memory low when running many projects in parallel while enforcing a hard **VM boundary** between macOS and Linux, plus a **container boundary** between projects.
   - The Lima VM **never** mounts `~`, `~/Library/Keychains`, `~/.ssh`, `~/.gnupg`, or `~/Documents`. Only explicit repository workspaces are mounted.

2. **Uniform SSH Host Interface (GUI + CLI):**
   - Every running sandbox container exposes a dedicated loopback SSH port (`127.0.0.1:222xx`) using a sandbox-only keypair (never `~/.ssh/id_*`).
   - `grimnir-sandbox up <repo> [profile]` writes a managed entry (`Host sandbox-<repo>`) to `~/.ssh/config.d/grimnir-sandboxes`, allowing **Antigravity (`SSH Host`)**, **VS Code**, **Codex/Claude Desktop** (where SSH is supported), and all terminal CLI agents (`claude`, `codex`, `mistral-vibe`) to attach identically with the agent process running **inside** the sandbox.

3. **Centralized, Deny-by-Default Capability Profiles:**
   - Profiles live centrally in `grimnir` (`sandboxes/<repo>.json`) validated against `docs/sandbox-profile-v1.schema.json`.
   - Because profiles live outside the target repository, a sandboxed agent cannot edit its own permissions to escalate capabilities.
   - Any profile with `m5: "host-ops"` or non-empty `remote_hosts` MUST set `turbo_allowed: false` (enforced fail-closed by validator and launcher).

4. **Scoped Secrets Boundary (v1 Simple):**
   - The macOS host launcher reads **only** the secret names declared in the profile from a dedicated, minimal **`agent.keychain-db`** (never `login.keychain-db`) and injects them ephemerally into the container environment/tmpfs.
   - GitHub access uses a **repo-scoped fine-grained PAT** (single repo, `Contents: Read and write`, `Pull requests: Read and write`, `Actions: Read and write` so agents can rerun transient runner failures via `gh run rerun --failed`; `main` stays protected). Personal passwords and master SSH keys never enter the VM.
   - **PR Review inside `:code` Sandboxes (`GRIM-281`):** Standalone external review CLIs (`codex`, `agy`) are intentionally omitted from `:code` containers to avoid injecting extra LLM API keys; in-session read-only subagent review inside Antigravity substitutes for standalone CLI review.

5. **Network Egress Control (`audit` → `enforce`):**
   - Containers attach to an **internal container network** (`--internal`, no direct outbound route).
   - A zero-dependency HTTP/CONNECT allowlist proxy (`scripts/sandbox/egress-proxy.mjs`) runs outside the container (no TLS MITM; filters `host:port` on `CONNECT`) and enforces the profile's declared `network` tier (`none`, `tailnet-only`, `dev-allowlist`, `internet`).
   - Supports `--egress-mode=audit` (logs destinations that would be blocked while calibrating a new pilot) and `--egress-mode=enforce` (default hard `403` deny).

6. **Complementary macOS Host Guard:**
   - For non-sandboxed host sessions (e.g., local GUI sessions or `:ops` sessions), `scripts/sandbox/host-guard.sh` provides a pre-command denylist blocking `security delete-*` and any write/delete against `login.keychain-db`.

## Consequences

- **Positive:** Physical elimination of the macOS Keychain / `~/.ssh` / cross-repo blast radius in Turbo mode; sub-second container startup across many parallel repos; 100% OSS stack; consistent `SSH Host` UX across GUI and CLI tools.
- **Tradeoffs:** macOS-native builds (e.g., signed Tauri/Swift `.app` bundles) remain outside Linux containers; first-time onboarding of a new tool/IDE remote server should run once in `audit` mode to confirm required egress hostnames before locking `enforce`.

## Reversal

Remove managed entries in `~/.ssh/config.d/grimnir-sandboxes`, run `limactl delete grimnir-sandbox-host`, and revert this ADR/commit via `git revert`. No host Keychain or repository data is mutated by sandbox teardown.
