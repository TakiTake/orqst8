// One owner-operated process. Only the public key and a state digest go to the relay.
import { compactDecrypt, exportJWK, generateKeyPair } from "jose";
import { createHash } from "node:crypto";
import * as oauth from "oauth4webapi";

const seconds = () => Math.floor(Date.now() / 1000);
export class Failure extends Error {}
function requireValid(ok, stage = "FLOW_EXPIRED_OR_USED") {
  if (!ok) throw new Failure(stage);
}

async function request(stage, url, options) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new Failure(stage + "_NETWORK");
  }
  if (response.status !== 200) {
    let category = "";
    if (stage === "TOKEN") {
      try {
        const { error } = await response.json();
        if (
          [
            "invalid_client",
            "invalid_grant",
            "invalid_request",
            "unauthorized_client",
            "unsupported_grant_type",
            "invalid_scope",
          ].includes(error)
        )
          category = "_" + error;
      } catch {
        /* Discard untrusted bodies. */
      }
    }
    throw new Failure(stage + "_HTTP_" + response.status + category);
  }
  return response;
}

const transport = (stage) => ({
  [oauth.customFetch]: (url, options) => request(stage, url, options),
});

export function validateHost(host) {
  requireValid(
    /^orqst8-verify-[a-f0-9]{16}\.[a-z0-9-]{1,63}\.workers\.dev$/.test(host),
    "ORQ_VERIFY_HOST_SHAPE",
  );
}

export async function metadata(issuer, client) {
  requireValid(issuer && client, "EXPORT_ACCESS_ISSUER_AND_CLIENT");
  requireValid(
    typeof client === "string" &&
      /^[A-Za-z0-9_-][A-Za-z0-9._~-]*$/.test(client),
    "ACCESS_CLIENT_SHAPE",
  );
  requireValid(
    typeof issuer === "string" &&
      /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\/cdn-cgi\/access\/sso\/oidc\/[^/]+$/.test(
        issuer,
      ) &&
      issuer === new URL(issuer).origin + "/cdn-cgi/access/sso/oidc/" + client,
    "ACCESS_ISSUER_SHAPE_OR_CLIENT",
  );
  const response = await request(
    "METADATA",
    issuer + "/.well-known/openid-configuration",
  );
  const data = await response.json().catch(() => null);
  requireValid(data && typeof data === "object", "METADATA_JSON");
  const pinned = {
    issuer,
    authorization_endpoint: issuer + "/authorization",
    token_endpoint: issuer + "/token",
    jwks_uri: issuer + "/jwks",
  };
  for (const [key, value] of Object.entries(pinned))
    requireValid(data[key] === value, "METADATA_MISMATCH_" + key);
  const has = (key, value) =>
    Array.isArray(data[key]) && data[key].includes(value);
  requireValid(
    has("scopes_supported", "openid") &&
      has("response_types_supported", "code") &&
      has("grant_types_supported", "authorization_code_with_pkce") &&
      has("id_token_signing_alg_values_supported", "RS256"),
    "METADATA_CAPABILITY",
  );
  // Observed Access metadata uses the shorter key. Never downgrade Basic or S256.
  const methods =
    "token_endpoint_auth_methods_supported" in data
      ? "token_endpoint_auth_methods_supported"
      : "token_endpoint_auth_methods";
  requireValid(has(methods, "client_secret_basic"), "METADATA_BASIC");
  if ("code_challenge_methods_supported" in data)
    requireValid(
      has("code_challenge_methods_supported", "S256"),
      "METADATA_S256",
    );
  return {
    ...pinned,
    authorization_response_iss_parameter_supported:
      data.authorization_response_iss_parameter_supported === true,
  };
}

function validateCallback(as, client, callback, attempt) {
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
    "RELAY_CODE",
  );
  return params;
}

async function exchange(as, client, secret, params, redirect, attempt) {
  let stage = "TOKEN_REQUEST";
  try {
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.ClientSecretBasic(secret),
      params,
      redirect,
      attempt.verifier,
      transport("TOKEN"),
    );
    stage = "TOKEN_RESPONSE_OR_CLAIMS";
    const tokens = await oauth.processAuthorizationCodeResponse(
      as,
      client,
      response,
      {
        expectedNonce: attempt.nonce,
        requireIdToken: true,
      },
    );
    stage = "SIGNATURE_OR_JWKS";
    await oauth.validateApplicationLevelSignature(
      as,
      response,
      transport("JWKS"),
    );
    stage = "CLAIMS";
    const id = oauth.getValidatedIdTokenClaims(tokens);
    const now = seconds();
    requireValid(
      id && id.iat <= now && id.iat >= now - 300 && id.exp > now,
      "TIME",
    );
    requireValid(
      id &&
        id.aud === client.client_id &&
        (id.azp === undefined || id.azp === client.client_id) &&
        typeof id.sub === "string" &&
        /^[!-~]{1,255}$/.test(id.sub) &&
        !id.sub.includes("<"),
      "CLAIMS",
    );
    return id.sub;
  } catch (error) {
    if (error instanceof Failure) throw error;
    if (error.code === oauth.JWT_TIMESTAMP_CHECK) stage = "TIME";
    if (error.code === oauth.KEY_SELECTION) stage = "JWKS_KEY";
    if (error.cause?.claim === "nonce") stage = "NONCE";
    if (["iss", "aud", "azp"].includes(error.cause?.claim)) stage = "CLAIMS";
    throw new Failure(stage);
  }
}

export async function prepare(host) {
  validateHost(host);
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
    async function open(sealed, retryInput = false) {
      requireValid(!used && seconds() < deadline);
      used = !retryInput;
      requireValid(
        /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){4}$/.test(sealed),
        "RELAY_SHAPE",
      );
      used = true;
      let callback;
      try {
        const { plaintext } = await compactDecrypt(sealed, pair.privateKey, {
          keyManagementAlgorithms: ["RSA-OAEP-256"],
          contentEncryptionAlgorithms: ["A256GCM"],
        });
        callback = new URL(
          new TextDecoder("utf8", { fatal: true }).decode(plaintext),
        );
      } catch {
        used = !retryInput;
        throw new Failure("RELAY_DECRYPT");
      }
      requireValid(
        callback.origin + callback.pathname === redirect &&
          !callback.hash &&
          !callback.username &&
          !callback.password,
        "RELAY_REDIRECT",
      );
      let params;
      try {
        params = validateCallback(as, client, callback, attempt);
      } catch {
        throw new Failure("RELAY_STATE_OR_CODE");
      }
      let redeemed = false;
      return async (secret) => {
        requireValid(!redeemed && seconds() < deadline);
        redeemed = true;
        requireValid(
          typeof secret === "string" &&
            !!secret.trim() &&
            !/[\r\n<]/.test(secret),
          "SECRET_SHAPE",
        );
        const sub = await exchange(
          as,
          client,
          secret,
          params,
          redirect,
          attempt,
        );
        requireValid(seconds() < deadline);
        return sub;
      };
    }
    return {
      url: authorize.href,
      open,
      async complete(sealed, secret) {
        return (await open(sealed))(secret);
      },
    };
  }
  return { config, launch };
}
