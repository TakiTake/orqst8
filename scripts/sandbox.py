"""Cloud Shell only. Offline setup or one explicit synthetic CLI run."""
import getpass
import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import warnings
from pathlib import Path


def require(value):
    if not value:
        raise ValueError()


def hidden(label):
    return getpass.getpass(label + ": ")


def setup():
    values = {name: hidden(name) for name in (
        "REVIEW_SHA", "SANDBOX_LABEL", "SANDBOX_TEAM", "SANDBOX_DB",
        "PRODUCTION_DB_COMPARE_ONLY", "OWNER_AUD", "AGENT_AUD", "SERVICE_CLIENT_ID")}
    email = hidden("Exact Access email")
    require(re.fullmatch(r"[^@\s]+@[^@\s]+", email))
    values["OWNER_EMAIL_HASH"] = hashlib.sha256(email.encode()).hexdigest()
    subprocess.run(["node", "scripts/preview.mjs"], check=True, env={**os.environ, **values})


def run(preflight=False):
    agent = json.loads(Path(".sandbox/agent.json").read_text())["previews"]["vars"]
    owner = json.loads(Path(".sandbox/owner.json").read_text())["previews"]["vars"]
    host = agent["HOST"]
    require(re.fullmatch(r"trial-orqst8-sandbox-agent\.[a-z0-9-]{1,63}\.workers\.dev", host))
    require(host == "trial-orqst8-sandbox-agent." + hidden("Confirm workers.dev account label") + ".workers.dev")
    headers = {"Content-Type": "application/json", "User-Agent": "orqst8-sandbox-cli/1 (synthetic trial)"}
    if preflight:
        # Extra field is invalid for inbox and returns before the first D1 call.
        invalid = b'{"preflight":true}'
        conn = http.client.HTTPSConnection(host, timeout=10)
        try:
            conn.request("POST", "/inbox", invalid, headers)
            response = conn.getresponse()
            require(response.status == 403 and "json" not in response.getheader("Content-Type", "").lower())
            print("ANONYMOUS_403_NON_JSON")
        finally:
            conn.close()
    client = hidden("Sandbox Client ID")
    fingerprint = "\n".join(["https://" + agent["TEAM"] + ".cloudflareaccess.com", agent["AUD"], client])
    require(hashlib.sha256(fingerprint.encode()).hexdigest() == owner["SERVICE_HASH"])
    secret = hidden("Sandbox Client Secret")
    require(re.fullmatch(r"[!-~]{1,512}", secret))

    headers.update({"CF-Access-Client-Id": client, "CF-Access-Client-Secret": secret})
    if preflight:
        conn = http.client.HTTPSConnection(host, timeout=10)
        try:
            conn.request("POST", "/inbox", invalid, headers)
            response = conn.getresponse()
            require(response.status == 400 and response.getheader("Content-Type", "").split(";")[0] == "application/json")
            require(json.loads(response.read(2048)) == {"ok": False})
            print("SERVICE_400_JSON")
            return
        finally:
            conn.close()

    def post(op, **body):
        conn = http.client.HTTPSConnection(host, timeout=10)
        try:
            conn.request("POST", "/" + op, json.dumps(body).encode(), headers)
            response = conn.getresponse()
            require(response.status == 200 and response.getheader("Content-Type", "").startswith("application/json"))
            data = json.loads(response.read(2048))
            require(data["ok"] is True)
            print(op, "OK")
            return data["value"]
        finally:
            conn.close()

    task = post("inbox")["id"]
    require(re.fullmatch("[a-f0-9-]{36}", task))
    lease = post("claim", task=task)["lease"]
    require(re.fullmatch("[a-f0-9-]{36}", lease))
    for op in ["start", "message", "submit"]:
        receipt = post(op, task=task, lease=lease)
    require(receipt["status"] == "review")


if __name__ == "__main__":
    warnings.simplefilter("error", getpass.GetPassWarning)
    try:
        require(sys.stdin.isatty() and sys.stderr.isatty())
        {"setup": setup, "run": run, "preflight": lambda: run(True)}[sys.argv[1]]()
    except BaseException:
        sys.exit("STOP: check mode, terminal, pinning, Access and window.")
