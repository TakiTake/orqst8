"""Owner-run Linux Cloud Shell helper. Offline unless invoked with --inspect or --put."""
import getpass
import json
import os
import re
import subprocess
import sys
import warnings

WRANGLER = "./node_modules/.bin/wrangler"
UUID = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"


def require(ok):
    if not ok:
        raise ValueError()


def hidden(label, pattern):
    value = getpass.getpass(label + ": ")
    require(re.fullmatch(pattern, value))
    return value


def settings():
    label = hidden("workers.dev account label only", r"[a-z0-9][a-z0-9-]{0,62}")
    client = hidden("Client ID", r"[A-Za-z0-9_-][A-Za-z0-9._~-]*")
    issuer = hidden("Issuer", r"https://[a-z0-9-]+\.cloudflareaccess\.com/cdn-cgi/access/sso/oidc/" + re.escape(client))
    raw = json.dumps(dict(origin=f"https://orqst8.{label}.workers.dev",
                          issuer=issuer, authorization_endpoint=issuer + "/authorization",
                          token_endpoint=issuer + "/token", jwks_uri=issuer + "/jwks",
                          client=client, owner=hidden("Verified sub", r"[!-~]{1,255}"),
                          secret=hidden("Client secret", r"[!-~]+")), separators=(",", ":"))
    subprocess.run(["node", "scripts/check-oidc.mjs"], input=raw, text=True,
                   capture_output=True, check=True)
    return raw


def cli(*args, data=""):
    env = dict(os.environ, WRANGLER_WRITE_LOGS="false", WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_SANITIZE="true", CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV="false")
    return subprocess.run([WRANGLER, *args, "--name", "orqst8",
                           "--config", "wrangler.production.jsonc"],
                          env=env, input=data, capture_output=True, text=True,
                          timeout=60, check=True).stdout


def latest():
    listed = json.loads(cli("versions", "list", "--json"))
    require(all(x["metadata"]["created_on"] < listed[-1]["metadata"]["created_on"]
                for x in listed[:-1]))
    return listed[-1]["id"]


def inspect_version(expected):
    require(re.fullmatch(UUID, expected))
    v = json.loads(cli("versions", "view", expected, "--json"))
    require(v["id"] == expected)
    entries = v["resources"]["bindings"]
    bindings = {item["name"]: item for item in entries}
    if len(entries) != len(bindings):
        sys.exit("STOP DUPLICATE_BINDINGS")
    for name, kind in (("OIDC_CONFIG", "secret_text"), ("DB", "d1"),
                       ("ORQ_ENV", "plain_text"), ("ASSETS", "assets")):
        if bindings.get(name, {}).get("type") != kind:
            sys.exit("STOP BINDING_" + name)
    db = bindings["DB"]
    if db.get("database_id", db.get("id")) != os.environ["ORQ_D1_ID"]:
        sys.exit("STOP DB_MISMATCH")
    if bindings["ORQ_ENV"].get("text") != "production" or len(entries) != 4:
        sys.exit("STOP ENV_OR_EXTRA_BINDINGS")
    return v


def inspect_active():
    traffic = json.loads(cli("deployments", "status", "--json"))["versions"]
    if len(traffic) != 1 or traffic[0]["percentage"] != 100:
        sys.exit("STOP TRAFFIC")
    active = traffic[0]["version_id"]
    version = inspect_version(active)
    print("ACTIVE_BINDINGS_OK")
    print("LATEST_MATCH" if active == latest() else "LATEST_DIFFERS")
    message = (version.get("annotations") or {}).get("workers/message")
    print("SECRET_UPDATE_LABEL" if message == "Updated secret \"OIDC_CONFIG\"" else "LABEL_UNCONFIRMED")
    expected = hidden("Expected Secret version B ID (or ? if unknown)", UUID + r"|\?")
    if expected == "?":
        sys.exit("STOP VERSION_UNCONFIRMED")
    if expected != active:
        sys.exit("STOP ACTIVE_MISMATCH")
    print("ACTIVE_MATCH")


def put(candidate, raw):
    # This check is not atomic. The operator must have exclusive write access.
    before = inspect_version(candidate)
    etag = before["resources"]["script"]["etag"]
    require(etag and latest() == candidate)
    output = cli("versions", "secret", "put", "OIDC_CONFIG", data=raw)
    ids = re.findall(r"Created version (" + UUID + r") with secret OIDC_CONFIG\.", output)
    if len(ids) != 1 or ids[0] == candidate:
        sys.exit("STOP WRITE_UNCONFIRMED")
    created = ids[0]
    print("Private version B ID:", created, flush=True)
    after = inspect_version(created)
    if after["resources"]["script"]["etag"] != etag or latest() != created:
        sys.exit("STOP VERSION_DRIFT")
    print("NEW_VERSION_METADATA_OK")


def main():
    warnings.simplefilter("error", getpass.GetPassWarning)
    require(all(stream.isatty() for stream in (sys.stdin, sys.stdout, sys.stderr)))
    require(not any(os.getenv(k) for k in ("NODE_OPTIONS", "NODE_DEBUG", "NODE_DEBUG_NATIVE",
                                          "CLOUDFLARE_API_BASE_URL", "CF_API_BASE_URL",
                                          "SSLKEYLOGFILE", "WRANGLER_LOG", "OIDC_CONFIG")))
    require(sys.argv[1:] in ([], ["--put"], ["--inspect"]))
    if sys.argv[1:]:
        if not re.fullmatch("[a-f0-9]{32}", os.getenv("CLOUDFLARE_ACCOUNT_ID", "")):
            sys.exit("STOP ACCOUNT_ID")
        if not re.fullmatch(UUID, os.getenv("ORQ_D1_ID", "")):
            sys.exit("STOP DB_ID")
        if sys.argv[1] == "--inspect":
            return inspect_active()
        candidate = hidden("Exclusive writes confirmed. Reviewed latest candidate ID", UUID)
        require(input("Routes closed and all other writers stopped? Type PUT: ") == "PUT")
        put(candidate, settings())
    else:
        settings()
        print("Shape OK. No upload.")


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        sys.exit("STOP: check inputs and version history privately. Do not retry blindly.")
