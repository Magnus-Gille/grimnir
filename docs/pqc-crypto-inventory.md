# PQC / AI-cryptanalysis exposure — estate crypto inventory (GOPS-25)

Status: 2026-12-03, v1. Source-level inventory only: it records what the repositories' code and
documents say. **Nothing here is verified on a live host**; every "live check" row is an open
action, not a finding. No secret values, hostnames, or key material are recorded.

## Why now

- 2026-12-02: ONCD, NSA and CISA issued a joint statement that frontier-AI labs disclosed
  discoveries affecting the security of *some* cryptographic systems. Official assessment: no
  immediate, widespread threat. No algorithms were named.
- NSA CSA "Immediate Actions to Push Toward Post-Quantum" (PP-26-4956, December 2026, v1.0) orders
  quick wins: (1) inventory where cryptography is used, recording key establishment, signatures
  and certificates; (2) move TLS to 1.3 with approved profiles, enabling PQC/hybrid key exchange
  (IETF RFC 10024) where available and removing weak EC/DH groups; (3) PQC-capable CAs/roots of trust;
  (4) replace or reissue certificates, PKI and code-signing; (5) update software/firmware to
  enable PQC and then configure the product to use only the approved profile; (6) triage
  non-upgradable systems, isolate them and add live detection of weak legacy cryptography.
- CNSA 2.0 targets in the appendix: AES-256, ML-KEM-1024, ML-DSA-87, SHA-384/512, and LMS/XMSS for
  firmware signing. CNSA 1.0 is the interim: P-384 (ECDH/ECDSA), RSA 3072, AES-256, SHA-384.
- The CSA is written for national-security-system owners. Grimnir is a personal system, so it is
  used as a hardening checklist, not as a compliance obligation.

## Classification

Public-key primitives (key exchange, signatures) are the concern; symmetric 256-bit and 256-bit
hashes are treated as adequate for now.

| Area | Primitive in use (from source/docs) | Class | Data lifetime / HNDL | Crypto-agility | Disposition |
|---|---|---|---|---|---|
| Task signing and tokens (Hugin `docs/security/task-signing.md`, Ratatoskr `src/task-signing.ts`, Mimir `src/share-token.ts`, Hugin broker attestations/receipts, Munin cursors) | HMAC-SHA256 with shared secrets | Symmetric | Short-lived authentication tags | Medium: Hugin's format carries a versioned `v2:` prefix and the doc names Ed25519 as a possible upgrade | Adequate; no action |
| Autonomy authorizations and proposals: owner/recovery-worker keys (`scripts/sign-autonomy-owner-authorization.sh`, `verify-…mjs`, Hugin `src/autonomy/w0-authority.ts`, gille-inference `roster-proposal.ts`, Brokkr `node-inventory.mjs`, `relocation-planner.mjs`, `lib/autonomy-authorization.mjs`) | Ed25519 signatures | **Public-key signature** | Authorizations are bounded/expiring; forgery risk, not HNDL | Medium: scripted, schema-versioned contract | Track; plan a hybrid/ML-DSA-capable signature scheme when tooling exists |
| Munin OAuth/bearer (`munin-memory/src/oauth.ts`, `security.ts`) | AES-256-GCM wrapping of client secrets, PKCE (handled by the OAuth SDK; `code_challenge` is stored), SHA-256 token hashes | Symmetric/hash | Long-lived stored data, but at-rest symmetric | High | Adequate; no action |
| Offsite backups (munin-memory `docs/offsite-backup.md`, Mimir `docs/offsite-backup.md`, Brokkr `docs/archive-offsite.md`) | rclone `crypt` (client-side, symmetric) | Symmetric | Long-lived; no public-key step in the data path | Medium: crypt key custody is per service | Adequate; transport to the remote is the TLS row below |
| SSH access and host keys (Brokkr runbooks) | Ed25519 user/host keys; `ed25519-sk` for the M5 backup key | **Public-key signature** + KEX negotiated by OpenSSH | Interactive sessions: HNDL applies to the KEX | High: sshd config is host-owned | **Live check**: confirm a PQ-hybrid KEX (`sntrup761x25519-sha512`, default since OpenSSH 9.0, or `mlkem768x25519-sha256`, since 9.9) is negotiated for every client/server pair, including macOS clients, then pin KexAlgorithms; host-key signatures follow OpenSSH's PQ signature roadmap |
| Tailscale mesh (all service-to-service traffic, `docs/network-operating-model.md`) | WireGuard (Curve25519, ChaCha20-Poly1305; general knowledge, not stated in our docs) | **Public-key KEX, no PQ today** | Everything inter-node rides this; HNDL is the main exposure | Low: vendor-controlled | Track upstream; inventory the inner protocols (plain-HTTP service calls, DERP-relayed traffic) that rely on the mesh alone; keep payload-level protections (bearer auth, encrypted backups) so the mesh is not the only layer |
| Public ingress (Cloudflare edge to clients, per `docs/threat-model.md`) | TLS terminated at the vendor edge | **Public-key KEX/certs** | Browser/client sessions | Vendor-controlled | **Live check**: confirm the edge negotiates hybrid `X25519MLKEM768` with a current client, and check the origin leg (tunnel to edge) as well |
| Third-party APIs (LLM providers, GitHub, Plane, Telegram) | Vendor TLS | Vendor-controlled | Prompts/code in transit | Vendor-controlled | Track vendor announcements; nothing to configure locally |
| Git/commit/PR integrity | SHA-1 object IDs (git); signing schemes of our own are the HMAC and Ed25519 rows above | Hash | n/a | n/a | No action |
| Weak primitives in own code (MD5, SHA-1, RSA, DSA) | Non-security uses only: MD5 alert fingerprint (`heimdall/src/munin-sync.js`), SHA-1 file hash and name suffix (`grimnir/scripts/output-audit.py`, `gille-inference/src/homeserver/deep-research-cli.ts`); no RSA/DSA found | Hash (non-security) | n/a | n/a | Optional cleanup to SHA-256; not a PQC item |
| Heimdall | SHA-256 digests; SSH probes use Ed25519 keys | Hash + public-key signature | Telemetry | Medium | Covered by the SSH row; no action |

## Prioritised plan

1. **Verify live KEX on SSH and public ingress** (BROKKR / GOPS). Needs access to the hosts and
   a current client; owner-run, so it is a ticket and not something this document can assert.
2. **Tailscale post-quantum**: track upstream; decision point is when the vendor ships a PQ
   handshake. Until then, do not rely on the mesh as the only confidentiality layer.
3. **Ed25519 authorization/proposal signatures** (Hugin, gille-inference, Brokkr, Grimnir; the main public-key surface): schema already versioned; adopt a
   hybrid/ML-DSA scheme when the verifying tools support it. Low urgency (short-lived, not HNDL).
4. **Inventory upkeep**: re-run this review when a component adds public-key cryptography or a
   transport; record new algorithms in the owning repository's docs.

## Additional surfaces to track

- **Outbound client TLS runtime**: hybrid ML-KEM in TLS depends on the TLS library per node and per
  language (Node/OpenSSL, Go/rclone, Python). Older OpenSSL builds will not offer it. Needs a
  per-node version check (live evidence).
- **Grimnir Control pairing/transport**: Apple frameworks, hardware-bound keys, effectively
  non-upgradable by us; LAN-only (owner decision 2026-07-31) limits harvest exposure.
- **Freja C2PA signatures**: Secure Enclave ES256 signatures are long-lived, so forgery risk is
  higher than for short-lived authorizations; depends on Apple and C2PA tooling.
- **Non-upgradable hardware**: FIDO `ed25519-sk` keys, Pi bootloader/EEPROM signing, Apple firmware.
- **Supply-chain signatures**: git tag signing, apt, npm, the prebuilt `mm-dist` artifact; vendor-tracked.
- **ACME certificates and Cloudflare Access JWTs**: short-lived authentication; watch only.
- **rclone crypt**: the cipher is symmetric, so strength rests on passphrase entropy.
- Telegram bot chats are not end-to-end encrypted: a data-classification note, not a PQC item.

Not covered here and still unknown: algorithms used inside closed-source third-party clients on
the owner's devices, and the exact OpenSSH/TLS library versions on each node (live evidence).
