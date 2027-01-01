"""Synthetic only. Never start Wrangler or read Cloudflare credentials."""
import json
import runpy
import uuid
from types import SimpleNamespace
from unittest.mock import patch

helper = runpy.run_path("scripts/owner-secret.py")
candidate = str(uuid.uuid4())
secret = uuid.uuid4().hex
values = ["sandbox", "synthetic", "https://example.cloudflareaccess.com/cdn-cgi/access/sso/oidc/synthetic", "subject", secret]
with patch("getpass.getpass", side_effect=values):
    raw = helper["settings"]()
assert "machineAudience" not in json.loads(raw)
assert json.loads(raw)["origin"] == "https://orqst8.sandbox.workers.dev"
for latest in [str(uuid.uuid4()), candidate]:
    calls = []

    def fake(cmd, **options):
        assert secret not in str(cmd) and secret not in str(options["env"])
        calls.append(cmd[2])
        if cmd[2] == "list":
            return SimpleNamespace(stdout=json.dumps([{"id": latest}]))
        assert cmd[2:5] == ["secret", "put", "OIDC_CONFIG"]
        assert options["input"] == raw
        return SimpleNamespace(stdout="")

    with patch("builtins.print"), patch.dict("os.environ", {"CLOUDFLARE_ACCOUNT_ID": uuid.uuid4().hex}, clear=True), patch("subprocess.run", fake):
        try:
            helper["put"](candidate, raw)
        except ValueError:
            assert latest != candidate
        assert calls == (["list", "secret"] if latest == candidate else ["list"])
