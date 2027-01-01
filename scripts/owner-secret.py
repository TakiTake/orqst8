"""Owner-run Linux Cloud Shell helper. Offline unless explicitly invoked with --put."""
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


def put(candidate, raw):
    require(re.fullmatch(UUID, candidate))
    require(re.fullmatch("[a-f0-9]{32}", os.getenv("CLOUDFLARE_ACCOUNT_ID", "")))
    env = dict(os.environ, WRANGLER_WRITE_LOGS="false", WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_SANITIZE="true", CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV="false")

    def versions(*args, data=""):
        return subprocess.run([WRANGLER, "versions", *args, "--name", "orqst8",
                               "--config", "wrangler.production.jsonc"],
                              env=env, input=data, capture_output=True, text=True,
                              timeout=60, check=True).stdout

    # Wrangler 4.177.0 lists up to ten deployable versions in ascending creation order.
    # Not an atomic compare-and-set. The operator must have exclusive write access.
    listed = json.loads(versions("list", "--json"))
    require(listed[-1]["id"] == candidate)
    require(all(x["metadata"]["created_on"] < listed[-1]["metadata"]["created_on"]
                for x in listed[:-1]))
    versions("secret", "put", "OIDC_CONFIG", data=raw)
    print("Secret version created. Inspect versions before promotion.")


def main():
    warnings.simplefilter("error", getpass.GetPassWarning)
    require(all(stream.isatty() for stream in (sys.stdin, sys.stdout, sys.stderr)))
    require(not any(os.getenv(k) for k in ("NODE_OPTIONS", "NODE_DEBUG", "NODE_DEBUG_NATIVE",
                                          "SSLKEYLOGFILE", "WRANGLER_LOG", "OIDC_CONFIG")))
    require(sys.argv[1:] in ([], ["--put"]))
    if sys.argv[1:]:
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
