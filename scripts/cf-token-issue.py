#!/usr/bin/env python3
"""Issuer for Cloudflare credential rotation (GRIM-266). Feeds scripts/rotate-credential.py.

The NEW secret is written only to a non-terminal stdout, to be piped straight into
scripts/install-secret-stdin.py. It is never put in argv, env, a file or a log. The owner-held
bootstrap API token is read from an owner-only file named by an absolute path, never from argv/env.

  cf-token-issue.py check  --kind K --account-id A --token-id T --bootstrap-file F
      read-only: bootstrap token works, target exists/enabled, prints expiry (preflight/verify)
  cf-token-issue.py rotate --kind K --account-id A --token-id T --bootstrap-file F [--grace-hours N]
      rotates and emits the new secret on stdout (pipe only)
  cf-token-issue.py rotate ... --dry-run     validate inputs, send nothing

Kinds:
  access-service-token  POST /accounts/A/access/service_tokens/T/rotate with
                        previous_client_secret_expires_at = now + grace (default 24 h, 0 = immediate).
                        client_id is unchanged; only client_secret is emitted.
                        Needs "Access: Service Tokens Write".
  api-token             PUT /accounts/A/tokens/T/value. The old value is invalid at once (no grace),
                        so the install target must be pre-validated. Needs "Account API Tokens Write".
                        Rolling the bootstrap token itself locks you out unless the installer
                        rewrites the bootstrap file: use a separate bootstrap, never self-roll.

Exit codes: 0 ok, 2 invalid input (nothing sent), 3 refused before any write request,
4 outcome unknown after the write request was sent (a new secret may exist: reconcile with
`check`, never retry blindly). On any failure nothing secret is printed.
"""
import argparse
import datetime as dt
import json
import os
import re
import stat
import sys
from http.client import HTTPException
import urllib.error
import urllib.request

API = "https://api.cloudflare.com/client/v4"
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{20,256}$")
ID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
KINDS = ("access-service-token", "api-token")
TIMEOUT = 30
EXIT_INVALID, EXIT_REFUSED, EXIT_UNKNOWN = 2, 3, 4


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def http(method, url, bearer, body=None):
    """Return (status, parsed_json_or_None). Raises OSError on transport failure."""
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + bearer, "Content-Type": "application/json"})
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(req, timeout=TIMEOUT) as resp:
            raw, status = resp.read(1 << 20), resp.status
    except urllib.error.HTTPError as exc:
        raw, status = exc.read(1 << 20), exc.code
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, None


def read_bootstrap(path):
    if not os.path.isabs(path):
        raise ValueError("bootstrap file must be an absolute path")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
            raise ValueError("bootstrap file must be a regular, owner-owned file with mode 0600")
        text = os.read(fd, 4097).decode("ascii", "strict").strip()
    finally:
        os.close(fd)
    if not TOKEN_RE.match(text):
        raise ValueError("bootstrap file must hold exactly one API token line")
    return text


def paths(kind, account, token):
    if kind == "access-service-token":
        base = f"{API}/accounts/{account}/access/service_tokens/{token}"
        return base, base + "/rotate"
    base = f"{API}/accounts/{account}/tokens/{token}"
    return base, base + "/value"


def check(args, bearer):
    get_url, _ = paths(args.kind, args.account_id, args.token_id)
    try:
        status, js = http("GET", get_url, bearer)
    except (OSError, HTTPException):
        print("check failed: transport error", file=sys.stderr)
        return EXIT_REFUSED
    if status != 200 or not isinstance(js, dict) or js.get("success") is not True:
        print(f"check failed: HTTP {status}", file=sys.stderr)
        return EXIT_REFUSED
    res = js.get("result") or {}
    if args.kind == "access-service-token" and res.get("enabled") is False:
        print("check failed: service token is disabled", file=sys.stderr)
        return EXIT_REFUSED
    # allowlisted metadata only; never an id or secret
    print(f"ok kind={args.kind} expires_at={res.get('expires_at') or 'none'}")
    return 0


def rotate(args, bearer):
    _, url = paths(args.kind, args.account_id, args.token_id)
    if sys.stdout.isatty():
        print("refusing: stdout is a terminal; pipe into the installer", file=sys.stderr)
        return EXIT_REFUSED
    method, body = "PUT", {}
    if args.kind == "access-service-token":
        method = "POST"
        if args.grace_hours:
            until = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=args.grace_hours)
            body = {"previous_client_secret_expires_at": until.strftime("%Y-%m-%dT%H:%M:%SZ")}
        else:
            body = {}
    try:
        status, js = http(method, url, bearer, body)
    except (OSError, HTTPException):
        # The request may have reached Cloudflare: a new secret could exist.
        print("outcome unknown: transport error after the write request", file=sys.stderr)
        return EXIT_UNKNOWN
    if status != 200 or not isinstance(js, dict) or js.get("success") is not True:
        # 4xx other than 408/429 means the write was rejected; 5xx/other is ambiguous.
        print(f"rotate failed: HTTP {status}", file=sys.stderr)
        return EXIT_REFUSED if 400 <= status < 500 and status not in (408, 429) else EXIT_UNKNOWN
    res = js.get("result")
    secret = res.get("client_secret") if args.kind == "access-service-token" and isinstance(res, dict) else res
    if not isinstance(secret, str) or not TOKEN_RE.match(secret):
        print("outcome unknown: success reply without a usable secret", file=sys.stderr)
        return EXIT_UNKNOWN
    sys.stdout.write(secret + "\n")
    sys.stdout.flush()
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", choices=("check", "rotate"))
    ap.add_argument("--kind", required=True, choices=KINDS)
    ap.add_argument("--account-id", required=True)
    ap.add_argument("--token-id", required=True)
    ap.add_argument("--bootstrap-file", required=True)
    ap.add_argument("--grace-hours", type=int, default=None)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    if not (ID_RE.match(args.account_id) and ID_RE.match(args.token_id)):
        print("invalid account or token id", file=sys.stderr)
        return EXIT_INVALID
    if args.kind == "api-token" and args.grace_hours is not None:
        print("grace-hours applies to access-service-token only", file=sys.stderr)
        return EXIT_INVALID
    if args.grace_hours is None:
        args.grace_hours = 24
    if not 0 <= args.grace_hours <= 720:
        print("grace-hours must be 0..720", file=sys.stderr)
        return EXIT_INVALID
    try:
        bearer = read_bootstrap(args.bootstrap_file)
    except (OSError, ValueError):
        print("bootstrap file unusable (absolute path, regular, owner-only 0600, one token)", file=sys.stderr)
        return EXIT_INVALID
    if args.dry_run:
        print(f"dry-run ok: would {args.mode} {args.kind}; nothing sent", file=sys.stderr)
        return 0
    return check(args, bearer) if args.mode == "check" else rotate(args, bearer)


if __name__ == "__main__":
    sys.exit(main())
