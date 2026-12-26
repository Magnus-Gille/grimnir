# Review guide — Grimnir

## Worst-case failures (always block)

1. **Secret or private-locator leak:** credentials, recovery material,
   private-envelope contents, raw private IPs, or private Tailscale locators
   committed into `services.json`, docs, scripts, or tests.
2. **Unreversible mutation or missing audit trail:** an autonomous mutation or
   deploy script drops its reversal recipe, audit event, or source-binding
   fail-closed check, or treats the canonical checkout as a deploy target.
3. **Authority / policy drift:** a change weakens documented policy in
   `docs/authority.md` or ADR-009 without explicit owner decision record, or
   silently changes repository visibility.
4. **Check bypass:** CI steps are removed, weakened, or skipped on required
   `shellcheck` / `test` jobs.

## Review rules

- Every behavioral claim requires a concrete `file:line` citation and trigger.
- Convert grounded defects into failing-then-passing regression tests where
  practical; explain declined findings.
- Cap minor style/naming nits at 3 per review; focus on correctness, security,
  and policy alignment.

## High-risk paths

- `.github/`
- `services.json`
- `scripts/deploy.sh`, `scripts/lib/`
- `docs/authority.md`, `docs/adr-009-host-os-updates-and-guarded-reboots.md`
- `Makefile`
