# Review guide — Grimnir

## Worst-case failures (always block)

1. **Secret or private-locator leak:** credentials, recovery material,
   private-envelope contents, raw private IPs, or private locators (including
   hostnames/URLs) committed anywhere in the tree.
2. **Irreversible mutation or missing audit trail:** an autonomous mutation or
   deploy script lacks or drops its reversal recipe, audit event, or
   source-binding fail-closed check, or lets the canonical checkout double as a
   deploy target or a Hugin workspace.
3. **Authority / policy drift:** a change weakens the hard rules in
   `AGENTS.md`, `docs/authority.md`, ADR-009, or threat-model/security/
   deployment policies indexed in `docs/index.md` without an explicit owner
   decision record, or changes (or automates changing) repository visibility
   without explicit per-repository owner approval in the current session.
4. **Check bypass:** CI steps are removed, weakened, or skipped on required
   `shellcheck` / `test` jobs (e.g. `paths-ignore`, dropping `pull_request`,
   `continue-on-error`, `|| true`, hollowing `make test`, or narrowing
   `.github/CODEOWNERS` or `REVIEW.md`).

## Review rules

- Every behavioral claim requires a concrete `file:line` citation and trigger.
- Convert grounded defects into failing-then-passing regression tests where
  practical; explain declined findings.
- Cap minor style/naming nits at 3 per review; focus on correctness, security,
  and policy alignment.

## High-risk paths

- `.github/`
- `AGENTS.md`, `CLAUDE.md`, `REVIEW.md`, `docs/index.md`
- `services.json`
- `scripts/deploy.sh`, `scripts/lib/`
- `docs/authority.md`, `docs/adr-009-host-os-updates-and-guarded-reboots.md`
- `Makefile`
