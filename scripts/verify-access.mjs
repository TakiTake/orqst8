// One owner-operated process. Only the public key and a state digest go to the relay.
import { compactDecrypt, exportJWK, generateKeyPair } from "jose";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import * as oauth from "oauth4webapi";

const seconds = () => Math.floor(Date.now() / 1000);
const transport = {
  [oauth.customFetch]: (url, options) =>
    fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    }),
};

function requireValid(ok) {
  if (!ok) throw Error();
}

async function metadata(issuer, client) {
  // Never send the secret to a URL selected by discovery or callback parameters.
  const base = new URL(issuer);
  requireValid(
    /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(base.origin) &&
      typeof client === "string" &&
      /^[A-Za-z0-9_-][A-Za-z0-9._~-]*$/.test(client) &&
      issuer === base.origin + "/cdn-cgi/access/sso/oidc/" + client,
  );
  const response = await fetch(issuer + "/.well-known/openid-configuration", {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  requireValid(response.status === 200);
  const data = await response.json();
  const pinned = {
    issuer,
    authorization_endpoint: issuer + "/authorization",
    token_endpoint: issuer + "/token",
    jwks_uri: issuer + "/jwks",
  };
  for (const [key, value] of Object.entries(pinned))
    requireValid(data[key] === value);
  const has = (key, value) =>
    Array.isArray(data[key]) && data[key].includes(value);
  requireValid(
    has("scopes_supported", "openid") &&
      has("response_types_supported", "code") &&
      has("grant_types_supported", "authorization_code_with_pkce") &&
      has("id_token_signing_alg_values_supported", "RS256"),
  );
  // Observed Access metadata uses the shorter key. Never downgrade Basic or S256.
  const methods =
    "token_endpoint_auth_methods_supported" in data
      ? "token_endpoint_auth_methods_supported"
      : "token_endpoint_auth_methods";
  requireValid(has(methods, "client_secret_basic"));
  if ("code_challenge_methods_supported" in data)
    requireValid(has("code_challenge_methods_supported", "S256"));
  return {
    ...pinned,
    authorization_response_iss_parameter_supported:
      data.authorization_response_iss_parameter_supported === true,
  };
}

async function exchange(as, client, secret, callback, redirect, attempt) {
  const params = oauth.validateAuthResponse(
    as,
    client,
    callback,
    attempt.state,
  );
  requireValid(
    params.getAll("code").length === 1 &&
      !!params.get("code") &&
      !params.has("access_token") &&
      !params.has("id_token"),
  );
  const response = await oauth.authorizationCodeGrantRequest(
    as,
    client,
    oauth.ClientSecretBasic(secret),
    params,
    redirect,
    attempt.verifier,
    transport,
  );
  const tokens = await oauth.processAuthorizationCodeResponse(
    as,
    client,
    response,
    {
      expectedNonce: attempt.nonce,
      requireIdToken: true,
    },
  );
  await oauth.validateApplicationLevelSignature(as, response, transport);
  const id = oauth.getValidatedIdTokenClaims(tokens);
  const now = seconds();
  requireValid(
    id &&
      id.aud === client.client_id &&
      (id.azp === undefined || id.azp === client.client_id) &&
      id.iat <= now &&
      id.iat >= now - 300 &&
      id.exp > now &&
      typeof id.sub === "string" &&
      /^[!-~]{1,255}$/.test(id.sub) &&
      !id.sub.includes("<"),
  );
  return id.sub;
}

export async function prepare(host) {
  requireValid(
    /^orqst8-verify-[a-f0-9]{16}\.[a-z0-9-]{1,63}\.workers\.dev$/.test(host),
  );
  const origin = "https://" + host;
  const redirect = origin + "/auth/callback";
  const pair = await generateKeyPair("RSA-OAEP-256");
  const attempt = {
    state: oauth.generateRandomState(),
    nonce: oauth.generateRandomNonce(),
    verifier: oauth.generateRandomCodeVerifier(),
  };
  const expires = seconds() + 900;
  const config = {
    name: host.split(".")[0],
    main: "../scripts/access-relay.mjs",
    compatibility_date: "2026-08-01",
    workers_dev: true,
    preview_urls: false,
    observability: {
      enabled: false,
      logs: { enabled: false, invocation_logs: false },
    },
    vars: {
      ORIGIN: origin,
      EXPIRES: String(expires),
      PUBLIC_KEY: JSON.stringify(await exportJWK(pair.publicKey)),
      STATE_HASH: createHash("sha256").update(attempt.state).digest("hex"),
    },
  };
  let launched = false;
  async function launch(issuer, clientId) {
    requireValid(!launched && seconds() < expires);
    launched = true;
    const as = await metadata(issuer, clientId);
    const client = {
      client_id: clientId,
      id_token_signed_response_alg: "RS256",
      [oauth.clockTolerance]: 0,
    };
    const authorize = new URL(as.authorization_endpoint);
    authorize.search = new URLSearchParams({
      response_type: "code",
      scope: "openid",
      client_id: clientId,
      redirect_uri: redirect,
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge_method: "S256",
      code_challenge: await oauth.calculatePKCECodeChallenge(attempt.verifier),
    }).toString();
    const deadline = Math.min(expires, seconds() + 300);
    let used = false;
    async function complete(sealed, secret) {
      requireValid(!used && seconds() < deadline);
      used = true;
      requireValid(
        typeof secret === "string" &&
          !!secret.trim() &&
          !/[\r\n<]/.test(secret),
      );
      const { plaintext } = await compactDecrypt(sealed, pair.privateKey, {
        keyManagementAlgorithms: ["RSA-OAEP-256"],
        contentEncryptionAlgorithms: ["A256GCM"],
      });
      const callback = new URL(
        new TextDecoder("utf8", { fatal: true }).decode(plaintext),
      );
      requireValid(
        callback.origin + callback.pathname === redirect &&
          !callback.hash &&
          !callback.username &&
          !callback.password,
      );
      const sub = await exchange(
        as,
        client,
        secret,
        callback,
        redirect,
        attempt,
      );
      requireValid(seconds() < deadline);
      return sub;
    }
    return { url: authorize.href, complete };
  }
  return { config, launch };
}

if (import.meta.main) {
  const lines = createInterface({ input: process.stdin, terminal: false })[
    Symbol.asyncIterator
  ]();
  const read = async () => {
    const line = await lines.next();
    requireValid(!line.done);
    return line.value;
  };
  const timer = setTimeout(() => {
    console.error("Expired.");
    process.exit(1);
  }, 900000);
  try {
    requireValid(
      process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY,
    );
    requireValid(process.env.ACCESS_ISSUER && process.env.ACCESS_CLIENT);
    // Check pinned public metadata before asking the operator to publish anything.
    await metadata(process.env.ACCESS_ISSUER, process.env.ACCESS_CLIENT);
    const check = await prepare(process.env.ORQ_VERIFY_HOST);
    mkdirSync(".access-check", { recursive: true, mode: 0o700 });
    const file = ".access-check/" + check.config.name + ".json";
    writeFileSync(file, JSON.stringify(check.config, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    console.error("Relay config ready:", file);
    console.error(
      "Temporary redirect:",
      check.config.vars.ORIGIN + "/auth/callback",
    );
    console.error(
      "After deploying the relay in a second terminal, type READY here.",
    );
    requireValid((await read()) === "READY");
    const flow = await check.launch(
      process.env.ACCESS_ISSUER,
      process.env.ACCESS_CLIENT,
    );
    console.error("Open privately within five minutes:", flow.url);
    console.error("Paste only the sealed page text and press Enter (hidden).");
    const sealed = await read();
    requireValid(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){4}$/.test(sealed));
    console.error("Enter client secret locally (hidden).");
    process.stdout.write((await flow.complete(sealed, await read())) + "\n");
  } catch {
    console.error("Verification failed. Stop and review the owner checklist.");
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
    process.stdin.destroy();
  }
}
