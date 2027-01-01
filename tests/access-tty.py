"""Exercise npm in a genuine Linux PTY. Never print captured terminal contents."""
import os
from pathlib import Path
import secrets
import subprocess
import termios
import urllib.parse as u

import pexpect


def exercise(case, expected):
    host = "orqst8-verify-" + secrets.token_hex(8) + ".sandbox.workers.dev"
    config = Path(".access-check", host.split(".")[0] + ".json")
    env = dict(os.environ, CASE=case, ACCESS_CLIENT="synthetic",
               ACCESS_ISSUER="https://test.cloudflareaccess.com/cdn-cgi/access/sso/oidc/synthetic",
               ORQ_VERIFY_HOST=host, NODE_OPTIONS="--import=./tests/access-provider.mjs")
    preflight = case in ("network", "status", "issuer", "preflight")
    if case == "issuer":
        env["ACCESS_ISSUER"] += "/.well-known/openid-configuration"
    args = ["run", "--silent", "verify:access"]
    if preflight:
        args.extend(["--", "--preflight"])
    p = pexpect.spawn("npm", args, env=env, encoding="utf8", timeout=12)
    original = termios.tcgetattr(p.child_fd)

    def wait(pattern):
        # pexpect exceptions can include the entire transcript.
        if p.expect([pattern, pexpect.TIMEOUT, pexpect.EOF]) != 0:
            raise AssertionError(case)
        assert "never-output" not in p.before

    def hidden():
        assert not termios.tcgetattr(p.child_fd)[3] & (termios.ECHO | termios.ECHONL)

    try:
        sealed = None
        if not preflight:
            wait("type READY here")
            hidden()
            if case == "interrupt":
                p.sendcontrol("c")
            elif case != "timeout":
                p.sendline("READY")
                wait(r"Open privately within five minutes: (https://[^\s]+)")
                query = u.parse_qs(u.urlparse(p.match.group(1)).query)
                wait("hidden")
                hidden()
                if case == "decrypt":
                    sealed = "aa.bb.cc.dd.ee"
                else:
                    url = query["redirect_uri"][0] + "?" + u.urlencode(dict(
                        code="code" + query["nonce"][0], state=query["state"][0]))
                    js = """
                    import relay from './scripts/access-relay.mjs';
                    import fs from 'node:fs';
                    const vars = JSON.parse(fs.readFileSync(process.argv[1])).vars;
                    const r = await relay.fetch(new Request(fs.readFileSync(0,'utf8')),vars);
                    console.log((await r.text()).split('</textarea>')[0].split('>').pop());
                    """
                    sealed = subprocess.check_output(
                        ["node", "--input-type=module", "-e", js, str(config)],
                        text=True, input=url).strip()
                if case == "partial":
                    sealed = sealed[:50]
                p.sendline(sealed)
                if case not in ("decrypt", "partial"):
                    wait("Enter client secret locally")
                    assert sealed not in p.before
                    hidden()
                    p.sendline("testonly")
        wait(expected)
        assert all(x not in p.before for x in ("testonly", "test-token", "Enter client secret", sealed or "never-output"))
        assert p.expect([pexpect.EOF, pexpect.TIMEOUT]) == 0
        assert not p.before.strip()
        assert termios.tcgetattr(p.child_fd) == original, case
        assert config.exists() != preflight
        p.close()
        assert (p.exitstatus == 0) == (case in ("valid", "preflight")), case
    finally:
        p.close(force=True)
        config.unlink(missing_ok=True)


for scenario, result in {
    "valid": "owner-success", "denied": "STOP TOKEN_HTTP_401_invalid_client",
    "preflight": r"Preflight OK \(TTY, inputs, public discovery only\)", "issuer": "STOP ACCESS_ISSUER_SHAPE_OR_CLIENT",
    "network": "STOP METADATA_NETWORK", "status": "STOP METADATA_HTTP_503",
    "partial": "STOP RELAY_SHAPE",
    "decrypt": "STOP RELAY_DECRYPT", "timeout": "STOP RELAY_TIMEOUT",
    "interrupt": "STOP INTERRUPTED",
}.items():
    exercise(scenario, result)
    print("PTY OK", scenario)
