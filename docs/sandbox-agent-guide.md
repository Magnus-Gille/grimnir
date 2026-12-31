# Grimnir Safe Turbo Sandboxes — Agent Guide

Quickstart for any AI agent or developer session (Antigravity, Claude Code, Codex, VS Code Remote SSH, or terminal) working inside the local Grimnir Safe Turbo Sandboxes (ADR-010, GRIM-270, GRIM-272).

## Active trust-zone sandboxes

Each sandbox runs as an isolated Linux ARM64 container inside the shared Lima VM (`grimnir-sandbox-host`) and is registered as a loopback SSH alias in `~/.ssh/config.d/grimnir-sandboxes` (included by `~/.ssh/config`):

| SSH Alias | Mounted repositories | Trust zone / notes |
|---|---|---|
| `sandbox-inference` | `/workspace/gille-inference`, `/workspace/evals`, `/workspace/tokenatlas` | Inference gateway, evals, and benchmark tooling |
| `sandbox-platform` | `/workspace/munin-memory`, `/workspace/heimdall` | Platform services (Node/SQLite), zero deploy/SSH authority |
| `sandbox-accounted` | `/workspace` (`erp-mafia/accounted`) | Isolated accounting/Next.js workspace, zero Fortnox/production secrets |

Single-repo profiles (`sandboxes/gille-inference.json`, `sandboxes/tokenatlas.json`, `sandboxes/munin-memory.json`, `sandboxes/heimdall.json`) remain supported with the exact same CLI.

## Connecting from Claude, Codex, Antigravity, or terminal

- **Desktop apps / IDEs (Antigravity, Claude Desktop, VS Code Remote SSH):** connect to the SSH host alias (e.g. `sandbox-inference`) and open `/workspace` (or `/workspace/<repo>`).
- **CLI / non-interactive execution:** run commands directly over SSH:
  ```bash
  ssh sandbox-inference 'cd /workspace/gille-inference && npm test'
  ```

## Preconfigured environment inside each sandbox

- **Runtime:** Linux ARM64, Node 24 LTS, Python 3.12 (`uv`, `pytest`), `bubblewrap` (`bwrap`), `build-essential`, `python3-dev`. (`sandbox-inference` enables `nested_sandbox: true` so `evals/tools/sandbox.py` and `hard_tasks/score.py` can run inner `bwrap` sandboxes.)
- **Baked-in skill:** `~/.agents/skills/m5-delegate/SKILL.md` (3-layer code factory + M5 delegation, backed by Munin `shared/playbooks` / `m5-delegation-and-code-factory`).
- **Tools & credentials** (injected from `agent.keychain-db`, never `login.keychain-db`):
  - `gh` + HTTPS git credential helper (`GH_TOKEN`, repo-scoped fine-grained PAT) — `git push` and `gh pr create` work out of the box.
  - `tix` (`TIX_TOKEN`) — Plane ticket CLI.
  - `m5` & `vibe` (`M5_GATEWAY_URL=https://inference.gille.ai`, `M5_API_KEY`, `M5_PROFILE=antigravity`) — local M5 inference via egress proxy.
  - `munin-memory` MCP (`MUNIN_TOKEN`) — shared persistent memory.
- **Node repositories:** Each Node repository mounts its own persistent Linux `node_modules` volume so Linux ARM64 native addons (e.g. `better-sqlite3`) do not collide with macOS Mach-O binaries. Run `npm ci` once inside the container.
- **Python repositories:** Each Python repository mounts its own persistent Linux `.venv` volume (isolating it from macOS `.venv` on the host). Run `uv sync` or `pytest` directly inside the container.

## Enforced security boundaries

- **No host access:** `/Users`, `login.keychain-db`, personal SSH keys, and unmounted repositories are not reachable.
- **No direct internet access:** The container sits on an isolated network (`grimnir-isolated`); all outbound traffic must traverse the per-sandbox HTTP/CONNECT allowlist proxy (`HTTP_PROXY` / `HTTPS_PROXY`, `egress_mode: enforce`).
- **No infrastructure or production access:** No SSH to `control-node`, `m5`, or `nas`, and no production/Fortnox secrets. All production deployments remain host-side via `grimnir/scripts/deploy.sh` with explicit owner authorization.

## Host management (macOS)

From the macOS host (outside any sandbox):

```bash
node ~/repos/grimnir/scripts/sandbox/grimnir-sandbox.mjs list
node ~/repos/grimnir/scripts/sandbox/grimnir-sandbox.mjs up inference
node ~/repos/grimnir/scripts/sandbox/grimnir-sandbox.mjs verify inference
node ~/repos/grimnir/scripts/sandbox/grimnir-sandbox.mjs down inference
```

See [adr-010-safe-turbo-sandbox.md](adr-010-safe-turbo-sandbox.md) for the full architecture and [sandbox-profile-v1.schema.json](sandbox-profile-v1.schema.json) for manifest validation rules.
