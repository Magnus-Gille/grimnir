# Credential inventory and expiry (GRIM-249)

`credentials.example.json` is the public-safe example of a metadata-only registry; the real, dated registry stays private (grimnir-ops) and is selected with `--registry` or `CRED_REGISTRY`. It is a metadata-only registry of every credential in the estate: issuer, consumers,
expiry or last rotation, the runbook that rotates it, a verification step and a reversal. It holds no
values, fingerprints, hashes, hostnames or private paths; `scripts/cred-status.py` rejects unknown
fields and value-shaped strings. Dates marked `confidence: reported` come from owner notes and must
be verified against the issuer.

```bash
python3 scripts/cred-status.py --registry PATH         # table sorted by days remaining; exit 1 if expired/expiring/flagged
python3 scripts/cred-status.py --warn-days 45
python3 scripts/cred-status.py --validate-only
```

Rotation itself stays with the owning repository's tool (Munin `munin-admin`, Hugin
`rotate-m5-gateway-key.sh`, Heimdall `producer-token-ops.py`, `m5 provision`, Brokkr offline rotation).
This registry only points at them. Where a live source exists (Hugin `/health`
`homeserver_credential`) it wins over the registry date.

## Cutover orchestrator

`scripts/rotate-credential.py plan|execute --config CFG <id>` runs preflight, issue, install and verify
for one credential. The secret moves only over one OS pipe from the issuer's stdout to the installer's
stdin (for Munin: `munin-admin ... --token-stdout`, MUNIN-440, piped into a stdin-reading installer),
never argv, env, files, logs or tickets. The command lists live in a private config (hosts and paths
are not in this repo). `plan` (default) runs nothing; `execute` needs an interactive terminal and the
owner typing the credential id, so routine agent runs stay on `plan` (a convention, not a boundary against an agent with shell access; the config must be an owner-owned 0600 regular file). Every run appends a secret-free audit
event (with the reversal recipe) to the config's `audit_log`. Exit 3 means the credential was issued but
the installer failed: reconcile state with the verify probe before issuing again, never retry blindly.

### Delegated mode (GRIM-265)

Some rotators mint, install and commit on their own and need the owner's terminal. They are wrapped
with `"mode": "delegated"`: `preflight` (read-only, output discarded), `rotate` (absolute path; inherits
the owner's terminal, no timeout, output never captured), `verify`. The entry must attest
`"tty_output": "sanitized"`, i.e. the tool prints no secret. The orchestrator never sees the secret
here either, but unlike pipe mode that is trusted to the tool rather than enforced. Any non-zero
`rotate` exit is exit 3 (outcome unknown) because a clean abort cannot be told from a partial commit
unless the tool documents a code for it. The audit logs `rotate-started` before the spawn.

| Credential | Mode | Wrapped command | Notes |
|---|---|---|---|
| M5 gateway owner key | delegated | the owner's `m5 ... rotate-owner` (gille-inference INFER-602) | Stages, probes both transports, updates the Keychain, commits, requires 401 for the retired key. Preflight must be a form that sends no backend request. M5 host changes stay with gille-inference (ADR-010); agents run `plan` only. |
| Heimdall producer token | pipe | `producer-token-ops.py register --replace --emit-token` (server) into `stage` + `cutover` (producer) | Fits the pipe model; `diagnose` on each side is the preflight; the verify step is a producer push probe. |
| Heimdall alert token | not wrapped | `alert-token-ops.py` | Two consumers rotate together; keep owner-run until it has a stdin path. |
| Brokkr offline-disk passphrase | not wrapped | owner ceremony in `brokkr/docs/offline-rotation.md` | Passphrase from the password manager at cryptsetup's prompt; wrapping would add a gate and an "ok" audit line that proves little. Registered with `last_rotated_at` + `max_age_days` so the timer tracks it; verify is the key-recovery check. |

The private config template with placeholders lives in grimnir-ops (`credentials/rotation-config.template.json`).

## Cloudflare credentials (GRIM-266)

`scripts/cf-token-issue.py` is the issuer for the pipe orchestrator: `rotate` writes the new secret
only to a non-terminal stdout (into `install-secret-stdin.py`), `check` is the read-only
preflight (it cannot test the installed secret: verify needs a probe that sends the consumer's real Cloudflare Access headers; `munin-auth-probe.py` sends a Bearer header and does not fit) (bootstrap token valid, target reachable (and enabled, for service tokens), prints `expires_at`). Both read the
owner-held **bootstrap API token** from an owner-only absolute file path (never argv or env). Where
that file lives is recorded in the owner's private notes, not here.

- **Access service token**: `POST .../access/service_tokens/{id}/rotate` with
  `previous_client_secret_expires_at = now + grace` (default 24 h). `client_id` stays the same, so
  only the secret field is installed; the old secret stays valid until the grace ends, and the
  verify step runs inside it. The window is fixed at rotate time: on verify failure the recovery is
  to restore the `.prev` file before the old secret expires. Every consumer of one token must be
  installed within the window (fan the install out in a single `install` command).
- **API token**: `PUT .../tokens/{id}/value`; the old value dies immediately, so preflight must
  validate the install target first. Never roll the bootstrap token with itself.
- **Least privilege**: a dedicated bootstrap token scoped to the account with only
  *Access: Service Tokens Write* (service-token rotation) and, only if API-token rolls are wanted,
  *Account API Tokens Write*. Nothing zone- or DNS-wide. Give it a short expiry and track it in the
  registry like any other credential. A bootstrap with Account API Tokens Write can mint tokens with
  its own rights: keep it separate from the service-token one.
- **Expiry tracking**: register every Cloudflare token in the private registry with `expires_at`.
  Use **both** Cloudflare's own expiring-token notification (independent of Grimnir being up) and the
  `grimnir-cred-expiry` timer (covers everything in one alert, and notices a missed rotation).
- Endpoints are from Cloudflare's API reference (service-token rotate with
  `previous_client_secret_expires_at`, token value roll); re-check them against the current docs
  before the first real rotation, which only the owner types.

## Consumer installer

`scripts/install-secret-stdin.py --file ABS --format env|json --key NAME` is the install step on the
consumer host. It reads exactly one token from stdin (refuses a terminal), checks the target is a
regular, non-symlink, owner-only (0600) file, replaces only the named env line or JSON field, writes
atomically (0600, fsync, descriptor-checked: no symlink, one link, owner-only, safe parent) and keeps the previous file as `<file>.prev` (an identical rerun is a no-op and never clobbers it); reversal is
`mv <file>.prev <file>` plus a restart. It prints no secret. Copy it to the consumer host once; the
orchestrator config then runs it over ssh, with a restart chained after it
(`... install-secret-stdin.py ... && systemctl restart <unit>`). A missing/duplicate key or bad target is
refused before the secret is consumed or anything is written.

Preflight with `install-secret-stdin.py ... --check` (same target validation, no stdin, no write) so a bad target is
caught BEFORE the issuer revokes the old credential. Verify with `scripts/munin-auth-probe.py`, which makes one
authenticated call with the installed credential; `munin-admin principals test` only evaluates ACL rules and cannot
prove a token works.

## Scheduled check

`scripts/cred-expiry-notify.sh` wraps `cred-status.py` for a timer: it sends one Telegram alert (via `scripts/lib/notify.sh`) naming credential ids, state and days when anything is expired, expiring, flagged or the registry is invalid, and stays silent otherwise. Units `systemd/grimnir-cred-expiry.service` / `.timer` run it daily 07:30 with `CRED_REGISTRY` pointing at the private registry checkout. Installing the units on a host is an owner step (not done by this change); `--dry-run` previews the alert.

Still open: OAuth wrap-key rotation (MUNIN-440; design proposal in the Munin repo).
