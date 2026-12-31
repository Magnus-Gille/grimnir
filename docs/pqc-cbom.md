# Post-Quantum & Cryptography Readiness (Mini-CBOM)

`crypto/cbom.yaml` is the single public-safe cryptographic bill of materials (mini-CBOM) and policy table for the Grimnir fleet (GRIM-285).

## Three-layer operating model

1. **Inventory (`crypto/cbom.yaml`, owned by `grimnir`)** — Lists public TLS endpoints, symbolic hosts, signing/identity keys, code-scan targets, and the policy table (NIST status, root-program deadlines, software version floors).
2. **Daily measurements (owned by `heimdall`, HEIM-140)** — Probes TLS key exchange (`X25519MLKEM768`) and full certificate chains, SSH host/user key algorithms, Tailscale peer versions (`>= 1.106.4`), and software floors (`cloudflared`, `openssh`, `openssl`) against the policy table, alerting only on state transitions.
3. **Host remediation (owned by `brokkr`, BROKKR-201)** — Applies controlled host-level upgrades such as updating `cloudflared` and adding ECDSA P-384 SSH host keys.

## Safety and privacy constraints

- **Public-safe only:** `crypto/cbom.yaml` MUST NOT contain private IP addresses, Tailscale `.ts.net` hostnames, secrets, or private key material. Use symbolic host identifiers (`control-node`, `m5`, `macbook`, `nas`).
- **Honest coverage:** Unaudited hosts, signing keys, and codebases are explicitly marked `coverage: unmeasured` so gaps remain visible rather than silently treated as green.
- **No mutation authority:** This inventory and policy table are advisory/read-only inputs; they do not authorize autonomous host or key mutations.

## Validation

Run `make test-pqc-cbom` (wired into `make test`) to validate schema structure, unique IDs, policy floors, and the anti-leak guard on `crypto/cbom.yaml`.
