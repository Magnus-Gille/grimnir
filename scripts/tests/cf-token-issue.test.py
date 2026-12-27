#!/usr/bin/env python3
"""Hermetic tests for scripts/cf-token-issue.py (GRIM-266). No network: http() is faked."""
import importlib.util, io, os, sys, tempfile, unittest
from contextlib import redirect_stderr, redirect_stdout

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location("cf", os.path.join(ROOT, "scripts/cf-token-issue.py"))
cf = importlib.util.module_from_spec(spec); spec.loader.exec_module(cf)

BOOT = "bootstrap_TOKEN_0123456789abcdefXYZ"
NEW = "new_SECRET_0123456789abcdefghijklmnop"
ACC, TOK = "a" * 32, "11111111-2222-3333-4444-555555555555"


class FakeOut(io.StringIO):
    def isatty(self):
        return False


class T(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.boot = os.path.join(self.d, "boot")
        with open(self.boot, "w") as fh:
            fh.write(BOOT + "\n")
        os.chmod(self.boot, 0o600)
        self.calls = []
        self.reply = (200, {"success": True, "result": {"client_secret": NEW, "enabled": True, "expires_at": "2027-02-16"}})
        cf.http = self.fake

    def fake(self, method, url, bearer, body=None):
        self.calls.append((method, url, bearer, body))
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply

    def run_cf(self, *extra, kind="access-service-token", mode="rotate"):
        out, err = FakeOut(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = cf.main([mode, "--kind", kind, "--account-id", ACC, "--token-id", TOK,
                            "--bootstrap-file", self.boot, *extra])
        return code, out.getvalue(), err.getvalue()

    def test_rotate_emits_only_secret_with_grace(self):
        code, out, err = self.run_cf("--grace-hours", "6")
        self.assertEqual(code, 0); self.assertEqual(out, NEW + "\n")
        m, url, bearer, body = self.calls[0]
        self.assertEqual(m, "POST"); self.assertTrue(url.endswith("/rotate")); self.assertEqual(bearer, BOOT)
        self.assertIn("previous_client_secret_expires_at", body)
        self.assertNotIn(BOOT, out + err)

    def test_api_token_roll_uses_put_value(self):
        self.reply = (200, {"success": True, "result": NEW})
        code, out, _ = self.run_cf(kind="api-token")
        self.assertEqual((code, out), (0, NEW + "\n"))
        self.assertEqual(self.calls[0][0], "PUT"); self.assertTrue(self.calls[0][1].endswith("/tokens/%s/value" % TOK))

    def test_api_token_rejects_grace(self):
        self.assertEqual(self.run_cf("--grace-hours", "1", kind="api-token")[0], cf.EXIT_INVALID)
        self.assertEqual(self.calls, [])

    def test_refuses_terminal_stdout(self):
        out, err = io.StringIO(), io.StringIO()
        out.isatty = lambda: True
        with redirect_stdout(out), redirect_stderr(err):
            code = cf.main(["rotate", "--kind", "access-service-token", "--account-id", ACC,
                            "--token-id", TOK, "--bootstrap-file", self.boot])
        self.assertEqual(code, cf.EXIT_REFUSED); self.assertEqual(self.calls, []); self.assertNotIn(NEW, out.getvalue())

    def test_dry_run_sends_nothing(self):
        code, out, _ = self.run_cf("--dry-run")
        self.assertEqual(code, 0); self.assertEqual(self.calls, [])

    def test_http_4xx_refused_5xx_and_transport_unknown_nothing_printed(self):
        self.reply = (403, {"success": False})
        code, out, _ = self.run_cf(); self.assertEqual((code, out), (cf.EXIT_REFUSED, ""))
        self.reply = (502, None)
        code, out, _ = self.run_cf(); self.assertEqual((code, out), (cf.EXIT_UNKNOWN, ""))
        self.reply = OSError("boom")
        code, out, _ = self.run_cf(); self.assertEqual((code, out), (cf.EXIT_UNKNOWN, ""))

    def test_success_without_usable_secret_is_unknown(self):
        self.reply = (200, {"success": True, "result": {"client_secret": "short"}})
        code, out, _ = self.run_cf(); self.assertEqual((code, out), (cf.EXIT_UNKNOWN, ""))

    def test_check_is_read_only_and_prints_metadata_only(self):
        code, out, _ = self.run_cf(mode="check")
        self.assertEqual(code, 0); self.assertEqual(self.calls[0][0], "GET")
        self.assertIn("expires_at=2027-02-16", out); self.assertNotIn(NEW, out)

    def test_check_disabled_token_fails(self):
        self.reply = (200, {"success": True, "result": {"enabled": False}})
        self.assertEqual(self.run_cf(mode="check")[0], cf.EXIT_REFUSED)

    def test_bootstrap_file_guards(self):
        os.chmod(self.boot, 0o644)
        self.assertEqual(self.run_cf()[0], cf.EXIT_INVALID)
        os.chmod(self.boot, 0o600)
        link = os.path.join(self.d, "link"); os.symlink(self.boot, link)
        self.boot = link
        self.assertEqual(self.run_cf()[0], cf.EXIT_INVALID)
        self.assertEqual(self.calls, [])

    def test_bad_ids_rejected(self):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = cf.main(["rotate", "--kind", "api-token", "--account-id", "../x",
                            "--token-id", TOK, "--bootstrap-file", self.boot])
        self.assertEqual(code, cf.EXIT_INVALID)


if __name__ == "__main__":
    unittest.main()
