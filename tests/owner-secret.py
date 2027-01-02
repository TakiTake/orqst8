"""Synthetic only. Never read Cloudflare credentials or contact Cloudflare."""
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
created, db = str(uuid.uuid4()), str(uuid.uuid4())
env = {"CLOUDFLARE_ACCOUNT_ID": uuid.uuid4().hex, "ORQ_D1_ID": db}
for case in ("wrong", "missing", "ok", "ambiguous", "drift", "inspect", "mismatch"):
    calls = []

    def fake(cmd, **options):
        assert secret not in str(cmd) and secret not in str(options["env"])
        calls.append(cmd[2])
        if cmd[2] == "status":
            result = {"versions": [{"version_id": created, "percentage": 100}]}
        elif cmd[2] == "list":
            latest = created if case in ("wrong", "inspect", "mismatch") or "secret" in calls else candidate
            result = [{"id": latest}]
        elif cmd[2] == "view":
            bindings = [{"name": "DB", "type": "d1", "id": db},
                        {"name": "ORQ_ENV", "type": "plain_text", "text": "production"},
                        {"name": "ASSETS", "type": "assets"}]
            if case != "missing":
                bindings.append({"name": "OIDC_CONFIG", "type": "secret_text"})
            etag = "different" if case == "drift" and cmd[3] == created else "same"
            result = {"id": cmd[3], "resources": {"bindings": bindings, "script": {"etag": etag}}}
        else:
            assert cmd[2:5] == ["secret", "put", "OIDC_CONFIG"] and options["input"] == raw
            text = "" if case == "ambiguous" else f"Created version {created} with secret OIDC_CONFIG."
            return SimpleNamespace(stdout=text)
        return SimpleNamespace(stdout=json.dumps(result))

    with patch("builtins.print") as out, patch.dict("os.environ", env, clear=True), patch("subprocess.run", fake):
        try:
            if case in ("inspect", "mismatch"):
                with patch("getpass.getpass", return_value=created if case == "inspect" else candidate):
                    helper["inspect_active"]()
            else:
                helper["put"](candidate, raw)
        except (ValueError, SystemExit) as error:
            assert case not in ("ok", "inspect")
            assert secret not in str(error)
        else:
            assert case in ("ok", "inspect")
        assert calls.count("secret") == int(case in ("ok", "ambiguous", "drift"))
        assert secret not in str(out.call_args_list)
        if case == "ok":
            assert created in str(out.call_args_list)
