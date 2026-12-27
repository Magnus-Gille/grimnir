# Evaluation: OpenShell and Workload Authorization Grant (GRIM-255)

Date: 2026-12-09. Owner request: Magnus Gille. Status: evaluation, no adoption decision taken.
This document authorizes no deployment, install, credential change or host mutation.

Sources: OpenShell repository at commit `e4bab46` (read via shallow clone), its docs
(v0.1.11 on docs.nvidia.com), the Anthropic WAG article, and IETF
`draft-carleton-workload-authz-grant-02` (November 2026). Grimnir facts come from the repositories
named inline; live host state was **not** inspected (cloud session, no device access to the Pis/M5).

## Verdict

| Item | Verdict | One-line reason |
|---|---|---|
| OpenShell as a platform (gateway + Docker/K8s/microVM + supervisor) | **Do not adopt now.** Keep as a benchmarked candidate. | Solves a real gap (OS confinement of non-Codex agent runtimes on the Pi) but is a 0.1.x platform that overlaps three confinement mechanisms we already have; footprint on a Pi 5 is unproven. |
| OpenShell ideas | **Take three**: placeholder credentials, per-binary L7 egress policy as data, prover-style boundary check. | Each is reachable without the platform. |
| OpenShell kernel probe | **Cheap, do it**: record Landlock/seccomp qualification of the Pis and M5. | Measured: 12-16 ms, tells us whether any Landlock-based option is even available. |
| WAG (the Anthropic products) | **No value today.** | Claude Tag and Managed Agents are not what Grimnir runs. |
| WAG (the pattern: short-lived signed per-agent assertion exchanged at the resource) | **Worth a design ticket**, after HUGIN-418 lands. | Fits Munin's static-bearer rotation burden and the T4 attribution gap; the draft is individual, unstable, with no revocation. |

Tickets filed from this evaluation are listed at the end.

## 1. What Grimnir already has (the baseline OpenShell must beat)

Facts verified in source:

- **Hugin runtimes.** `src/task-subprocess-env.ts` scrubs the child environment to a 12-variable
  allowlist. `AGENTS.md` states task path admission is "not filesystem confinement: runtimes retain
  their existing broader permissions". The Claude SDK and OpenCode lanes rely on tool-permission
  profiles, not an OS boundary (`hugin.service` hardening is only `NoNewPrivileges` and
  `RestrictAddressFamilies`; `ProtectSystem` is deliberately off); Codex spawns `codex exec --sandbox <read-only|workspace-write>`
  (`src/codex-sandbox.ts`, HUGIN-424). `egress-policy.ts` is an application-level fetch allowlist.
  Net: a prompt-injected Claude/OpenCode task runs as the service user and can read what that
  user can read. This is threat-model T1 (residual High).
- **Hugin research-spike Pi lane.** `src/research-spike-executor.ts` runs the Pi harness under
  bubblewrap with a throwaway HOME. The cage is weak (`--ro-bind / /`, so the host home stays
  readable) but it is a fourth in-estate mechanism, and tightening it is a cheap option.
- **M5 code_loop cage.** `gille-inference/src/homeserver/code-loop-cage.ts`: `systemd-run --user`
  transient unit, `pasta` network namespace with one forwarded loopback port to a per-run relay,
  `bwrap` with a tmpfs over the home directory, plus a fail-closed self-test run at provisioning and
  every job start. Its relay design already keeps the gateway key outside the cage.
- **Brokkr agent account.** `docs/agent-account.md`: dedicated unprivileged user, cgroup limits,
  per-uid nftables egress denying loopback/tailnet/LAN, fail-closed ordering.
- **Munin auth.** Static bearer keys (`MUNIN_API_KEY`, `_DPA`, `_CONSUMER`) resolved to a principal
  type, plus database-managed `agent` principals. `docs/runbook-munin-service-principals.md`
  (HUGIN-418) moves Hugin and friction-mcp onto their own scoped principals. Rotation is the
  owner-attended cutover in `docs/credential-inventory.md`.
- Open tickets in this area: HUGIN-424, INFER-526 (Gate D isolation), INFER-495, CCONF-56 (item 4
  asks for exactly an OS-isolation evaluation), CBATTLE-12.

## 2. OpenShell

### 2.1 What it is (facts)

Apache-2.0, ~907k lines of Rust in 49 crates, moved into the CNCF, version line 0.1.x with a stated
move to a release cadence. Support policy: security fixes only for the latest minor and N-1;
"experimental interfaces may change or be removed in a patch release".

Architecture: a **gateway** (control plane: identity, policy, providers, prover) and a **supervisor**
(trusted side: decides every connection, injects credentials, resolves DNS) with a **sandbox**
(untrusted side: Landlock + seccomp user-notification, non-root, zero capabilities). An outer fence is
supplied by the compute driver (Docker/Podman: no network; Kubernetes: NetworkPolicy; microVM: no NIC).
Agent TCP/DNS goes agent -> sandbox -> supervisor -> policy -> upstream. Fail closed: no supervisor
confirmation means the agent does not start; a lost supervisor freezes the agent.

Policy is declarative YAML (filesystem, Landlock, process identity, per-binary network rules with
optional L7 inspection of REST/GraphQL/**MCP tool names**/JSON-RPC), evaluated by OPA/Cedar. Credentials
are attached as **providers**: the agent sees opaque placeholders, the proxy swaps the real value only
for allowed binary + endpoint + path. Linux (Debian/Ubuntu x86_64 and aarch64) and Apple Silicon via
Docker Desktop are supported.

### 2.2 What I measured (this container: Linux 6.18, x86_64, root, Landlock ABI 7)

All commands ran in the disposable cloud container; nothing was installed on a Grimnir host.

1. **Policy prover** (`openshell-prover`, built from source, needs libz3). I modelled a Hugin-style
   boundary (Anthropic API, GitHub read-only, Munin) and six candidates. Each check took 7-82 ms.
   Results were correct and the counterexamples were actionable:

   | Candidate | Result | Counterexample |
   |---|---|---|
   | Subset of boundary | within_boundary | |
   | Adds an unlisted host | exceeds_boundary | `host=pastebin.example.test:443` |
   | GitHub read-write instead of read-only | exceeds_boundary | `method=PUT host=api.github.com` |
   | Landlock `best_effort` vs `hard_requirement` | exceeds_boundary | landlock compatibility |
   | Munin endpoint with no `protocol:` (L4 only) | exceeds_boundary | `protocol=l4` |
   | REST rule in `audit` mode | unsupported | "REST without enforced inspection" |

   Takeaway: the prover is a genuinely good, tiny, offline tool. It is only meaningful for policies that
   something enforces.

2. **Kernel qualification** (`openshell-sandbox capability-probe`, built from source, run as uid 65534
   with no capabilities and no-new-privs). Result: `qualified: true`, Landlock ABI 7, seccomp
   notification + ADDFD, socket loopback confinement, DNS relay, TCP allow/deny round trips all true.
   Wall time **12-16 ms** over three runs. One prerequisite surfaced: it failed with `EACCES` at the DNS
   relay bind until `net.ipv4.ip_unprivileged_port_start=0` was set (the container runtimes set this;
   a bare host install would have to).

**Not measured**, because there is no container daemon in this session: end-to-end sandbox start
latency, proxy/TLS-interception overhead, memory of gateway + supervisor, behaviour of Claude Code /
Codex / Node under a per-sandbox CA, and anything on aarch64 or on the Pi kernel. These are the
numbers that decide adoption and they are unknown.

### 2.3 Critique

Where it genuinely helps Grimnir:

- **Credential placeholders** attack CCONF-56 and T1 directly: a prompt-injected agent cannot exfiltrate
  a token it never holds. **Caveat found in review:** Hugin's Claude lane authenticates from
  `~/.claude/.credentials.json` (`hugin/src/index.ts:2528`), a subscription login, while OpenShell's
  Anthropic provider takes a Console API key. The headline benefit therefore misses the most valuable
  secret on the Pi unless that lane moves to metered API billing. Today Hugin task children get a scrubbed env, but anything readable by the
  service uid (the service `.env`, `~/.ssh`) is still reachable.
- **Per-binary, per-method egress** is strictly finer than Hugin's host allowlist. MCP-aware rules (tool
  name) could in principle stop an email-reading session from calling `memory_delete`.
- **Fail-closed qualification** matches Grimnir's own cage self-test philosophy.
- **OCSF audit events** speak to T4 (unattributed autonomous action).
- The prover gives CI-checkable "this profile never exceeds that boundary".

Where it does not fit, or is unproven:

- **Footprint versus "simplicity beats sophistication".** Gateway + container runtime (or K8s/microVM)
  + supervisor on a Pi 5 that already hosts Hugin, Munin and Heimdall. Unmeasured; plausibly several
  hundred MB and a daemon we do not run today.
- **Maturity.** 0.1.x, interfaces may change in a patch release, ~590 open issues, N-1 support window.
  Our deploy contracts pin exact SHAs and fail closed; upgrades would be a standing cost.
- **Overlap, with a correction.** Four mechanisms exist, but they are not equivalent for T1: the Brokkr
  agent account allows the public internet by design (it protects host and LAN, not exfiltration), and
  the research-spike cage leaves the host home readable. Only the M5 cage blocks general egress. Replacing a ~700-line
  cage (685 lines incl. comments) whose self-test we understand with a platform is a lateral move unless the L7/credential
  features are needed.
- **TLS interception by design.** The proxy terminates TLS with a per-sandbox CA injected into trust
  stores; clients that pin or use their own store (Node needs `NODE_EXTRA_CA_CERTS`) need care, and
  every agent API call becomes visible to the proxy.
- **Telemetry on by default** to an NVIDIA endpoint (`events.telemetry.data.nvidia.com`). It has an
  off switch (`OPENSHELL_TELEMETRY_ENABLED=false`), but it contradicts the no-phone-home default and
  must be disabled and egress-blocked on day one.
- **Shared kernel.** Landlock/seccomp are not a VM boundary; the microVM driver needs KVM, unverified
  on the Pi.
- **Binary identity is trust-on-first-use** (first observed SHA-256 is pinned).
- **Nested sandboxes.** Codex brings its own bubblewrap; Hugin already hit this class of problem once
  (`AF_NETLINK`, issue #218). Codex-inside-OpenShell is a likely friction point.
- **Each allowed endpoint is an exfiltration path**, DNS side channels are undiscussed in the docs.
  The sandbox contains an agent; it does not make a legitimately authorised request safe.

### 2.4 Recommendation

1. Do not adopt. Do not install on any Grimnir host.
2. Record kernel capability facts first (cheap, vendor-neutral): Landlock ABI, seccomp notification and
   unprivileged-userns availability on both Pis and the M5. A short syscall probe covers Landlock; OpenShell
   additionally needs ABI 3+, nested seccomp-notify with ADDFD, task-memory access and
   `SO_BINDTODEVICE` (support matrix), so its own probe is the better oracle for that question. Also
   record: Landlock in the active LSM list, Pi 5 16K page size (static binaries), the
   `ip_unprivileged_port_start` value and KVM presence. Without this, every confinement option is guesswork.
3. File one design ticket in Hugin to close the T1 gap for the non-Codex runtimes, with a bake-off of
   (a) the M5 cage pattern, (b) the Brokkr agent account, (c) OpenShell, judged by measured RAM on
   the Pi, install/upgrade burden, and whether Claude/Opencode/Pi run unmodified.
   Judging criteria must include: blocks exfiltration (not just LAN), works with Claude subscription
   auth, nests with Codex's own sandbox. A fourth candidate is per-task `systemd-run --user` units with a
   home tmpfs (the M5 pattern without `pasta`). Gate the OpenShell arm on the owner's container-daemon
   answer (section 5) before spending effort.
4. The one OpenShell feature no home-grown option replicates cheaply is **MCP tool-name egress rules**.
   Make it the explicit adoption trigger: if an interactive/untrusted-input session must be limited to
   a Munin tool subset at the network layer, revisit OpenShell.
5. Reuse the idea "agent holds a placeholder, a trusted relay holds the secret" where we already have a
   relay (M5 cage) and extend it to the Munin token for confined runs.
6. Comment on INFER-526 and CCONF-56 (item 4) pointing here; the M5 cage pattern is a candidate for
   the Linux half of INFER-526, not a claimed solution.

## 3. Workload Authorization Grant

### 3.1 What it is (facts, from the draft)

An OAuth profile (RFC 7523 `jwt-bearer` grant). A **workload identity provider** (the agent platform)
signs a short-lived JWT, `typ: oauth-wag+jwt`, claims `iss`, `sub` (opaque immutable agent id), `aud`
(the authorization server), `exp`, `iat`, `jti`, optional `scope`. The agent POSTs it to the AS token
endpoint (no client registration, no client auth), the AS verifies it against a **registration** (issuer
+ JWKS, set once by an admin, keys may be pasted statically), applies **its own policy** to map claims
to permissions, and returns an access token with no refresh token. The draft is an individual
Internet-Draft ("every aspect is subject to change"). It leaves **open**: revocation (not addressed),
replay (`jti` rejection optional), proof of possession (bearer assertion), agent ownership. It does
not mention MCP; the Anthropic article does, via an MCP extension.

Product side: Claude Tag (public beta) and Claude Managed Agents (private beta) issue WAGs; Datadog
and PostHog MCP servers accept them. The article is vendor material and gives no token or revocation
detail.

### 3.2 Does it solve a Grimnir problem?

The products: no. Grimnir runs Claude Code, Codex, Hugin executors and a local gateway, not Managed
Agents. Nothing turns on adopting Anthropic's issuer.

The pattern: partly, and the honest size of the win depends on HUGIN-418.

- Today's pain: Munin access is a static bearer per principal. Rotation is a manual, owner-attended,
  secret-over-a-pipe cutover (`docs/credential-inventory.md`); MUNIN-440 and GOPS-3 are open
  rotation work. HUGIN-418 already gives Hugin its own scoped `agent` principal, own audit client id
  and own revocation. That removes most of the "shared key" problem **per service**.
- What WAG adds beyond HUGIN-418: (1) **per-task** identity and scope (a task that ingests untrusted
  email gets a grant that cannot read `clients/*`; a data-layer least-privilege that holds even without
  an OS sandbox) and (2) **no long-lived Munin secret in the spawn path**: Hugin keeps one signing key,
  Munin stores only the public JWKS, and rotation is publishing a key, not moving a secret. (3) Munin's
  audit log could record the task id as `sub`, which narrows T4.
- Limits that stay: a short-lived token in a prompt-injected agent's environment is still
  exfiltratable within its lifetime; scope narrowing bounds the damage, a placeholder relay removes it.
  The draft gives no revocation, so expiry (minutes) is the only revocation. Single operator, single
  Munin: the multi-tenant motive behind WAG is mostly absent here. Task signing (HMAC, `src/task-signing.ts`)
  already authenticates submitters, so this would not be the first signing scheme in the estate.
- Munin side effort: it already runs an OAuth 2.1 provider (`src/oauth.ts`, dual legacy-bearer + OAuth
  verification). A `jwt-bearer` grant with a static-JWKS registration is additive. I did not size it
  beyond that and would not trust an estimate before a design.

### 3.3 Interop angle worth keeping an eye on

OpenShell's own "token grant" feature (SPIFFE JWT-SVID exchanged with a client assertion at a token
endpoint, injected by the proxy) is the enforcement-side companion of the same idea. If Munin accepted a
`jwt-bearer` assertion from a configured issuer, either Hugin or an OpenShell gateway could be that
issuer later. Designing Munin's side generically costs nothing and keeps both options open.

### 3.4 Recommendation

Design ticket only (Munin), explicitly sequenced after HUGIN-418 is applied and measured. The default
hypothesis should be that per-task narrowing can be had from existing database-managed `agent`
principals (`expires_at`, `namespace_rules` in `munin-memory/src/access.ts`) with short-lived principals
and no new grant type; `jwt-bearer` is the alternative to beat. The design must choose between them, and
must state what it does about revocation, replay and bearer exfiltration. A Hugin-side ticket for
the issuer depends on it and should not start first.

## 4. How the two fit together

They address different halves: OpenShell constrains what a running agent can reach and hold; WAG
constrains what a credential means. The strongest combination for the lethal-trifecta threat is a
confined runtime that never holds a real credential and a Munin grant that is scoped to one task. The
cheapest first step toward either is the same: know what the hosts' kernels support, and finish the
service-principal rollout.

## 5. Open questions for the owner

- Is a container daemon on the Hugin Pi acceptable at all? If no, OpenShell is out and the bake-off
  reduces to (a) and (b).
- Appetite for per-task Munin grants versus finishing and tightening HUGIN-418 rules first.

## 6. Reproduction

```
git clone --depth 1 https://github.com/ai-openshell/openshell && cd openshell
apt-get install -y libz3-dev
cargo build --release -p openshell-prover-cli -p openshell-sandbox     # toolchain 1.95.0
./target/release/openshell-prover check candidate.yaml --boundary boundary.yaml
sysctl -w net.ipv4.ip_unprivileged_port_start=0                         # container only
setpriv --reuid=65534 --regid=65534 --clear-groups --inh-caps=-all \
  --bounding-set=-all --no-new-privs ./target/release/openshell-sandbox capability-probe
```

Run these only in a disposable environment. The probe changes no persistent state; the sysctl line is
a host-wide setting and must not be applied to a Grimnir host without a ticket.

## 7. Filed from this evaluation

- BROKKR-188: record Landlock/seccomp-notify/userns/KVM facts for both Pis and the M5.
- HUGIN-429: design and bake-off for OS confinement of Claude/OpenCode runtimes (blocked by BROKKR-188).
- MUNIN-462: design-only, per-task scoped access (short-lived principals versus jwt-bearer), after HUGIN-418.
- Comments pointing here: INFER-526, CCONF-56.
