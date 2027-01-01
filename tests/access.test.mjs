import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { prepare } from "../scripts/verify-access.mjs";
import relay from "../scripts/access-relay.mjs";

const client = "synthetic";
const host = "orqst8-verify-0123456789abcdef.sandbox.workers.dev";
const issuer =
  "https://test.cloudflareaccess.com/cdn-cgi/access/sso/oidc/" + client;
const discovery = {
  issuer,
  authorization_endpoint: issuer + "/authorization",
  token_endpoint: issuer + "/token",
  jwks_uri: issuer + "/jwks",
  scopes_supported: ["openid"],
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code_with_pkce"],
  subject_types_supported: ["public"],
  id_token_signing_alg_values_supported: ["RS256"],
  token_endpoint_auth_methods: ["client_secret_basic", "client_secret_post"],
};
const keys = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
const jwk = {
  ...(await exportJWK(keys.publicKey)),
  kid: "test",
  alg: "RS256",
  use: "sig",
};
const secret = randomBytes(32).toString("hex");

for (const scenario of [
  "valid",
  "nonce",
  "issuer",
  "aud",
  "expired",
  "signature",
  "jwks",
  "azp",
  "wrong secret",
  "tampered",
  "wrong state",
  "wrong host",
  "expired relay",
  "bad discovery",
  "post only",
  "plain only",
  "redirect",
  "query token",
]) {
  test("Access relay and terminal: " + scenario, async (t) => {
    let params,
      exchanges = 0;
    const code = randomBytes(24).toString("hex");
    t.mock.method(globalThis, "fetch", async (url, opts) => {
      assert.equal(opts.redirect, "error");
      if (String(url) === issuer + "/.well-known/openid-configuration") {
        const meta = { ...discovery };
        if (scenario === "bad discovery")
          meta.token_endpoint = "https://wrong.test/token";
        if (scenario === "post only")
          meta.token_endpoint_auth_methods_supported = ["client_secret_post"];
        if (scenario === "plain only")
          meta.code_challenge_methods_supported = ["plain"];
        return Response.json(meta);
      }
      if (String(url) === issuer + "/jwks" && scenario === "jwks")
        return new Response(null, { status: 503 });
      if (String(url) === issuer + "/jwks")
        return Response.json({ keys: [jwk] });
      assert.equal(String(url), issuer + "/token");
      exchanges++;
      const body = new URLSearchParams(opts.body);
      assert.equal(opts.method, "POST");
      assert.equal(body.get("code"), code);
      assert.equal(
        body.get("redirect_uri"),
        "https://" + host + "/auth/callback",
      );
      assert.equal(body.has("client_secret"), false);
      assert.equal(
        createHash("sha256")
          .update(body.get("code_verifier"))
          .digest("base64url"),
        params.get("code_challenge"),
      );
      if (
        new Headers(opts.headers).get("authorization") !==
        "Basic " + btoa(client + ":" + secret)
      )
        return Response.json({ error: "invalid_client" }, { status: 401 });
      if (scenario === "redirect")
        return Response.redirect("https://wrong.test", 302);
      const now = Math.floor(Date.now() / 1000);
      const id_token = await new SignJWT({
        sub: "verified-owner",
        nonce: scenario === "nonce" ? "wrong" : params.get("nonce"),
        iss: scenario === "issuer" ? "https://wrong.test" : issuer,
        aud: scenario === "aud" ? "wrong" : client,
        azp: scenario === "azp" ? "other" : client,
        iat: now,
        exp: scenario === "expired" ? now - 5 : now + 600,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test" })
        .sign(scenario === "signature" ? other.privateKey : keys.privateKey);
      return Response.json({
        access_token: "never-output",
        token_type: "Bearer",
        id_token,
      });
    });
    const check = await prepare(host);
    const { vars } = check.config;
    assert.deepEqual(Object.keys(vars).sort(), [
      "EXPIRES",
      "ORIGIN",
      "PUBLIC_KEY",
      "STATE_HASH",
    ]);
    assert.equal(JSON.parse(vars.PUBLIC_KEY).d, undefined);
    assert.equal(check.config.observability.enabled, false);
    assert.equal(check.config.preview_urls, false);
    if (["bad discovery", "post only", "plain only"].includes(scenario)) {
      await assert.rejects(check.launch(issuer, client), {
        message: {
          "bad discovery": "METADATA_MISMATCH_token_endpoint",
          "post only": "METADATA_BASIC",
          "plain only": "METADATA_S256",
        }[scenario],
      });
      assert.equal(exchanges, 0);
      return;
    }
    const flow = await check.launch(issuer, client);
    await assert.rejects(check.launch(issuer, client));
    params = new URL(flow.url).searchParams;
    assert.equal(params.get("code_challenge_method"), "S256");
    assert.equal(params.get("scope"), "openid");
    assert.equal(params.get("response_type"), "code");
    assert.ok(params.get("nonce"));
    const callback = new URL(params.get("redirect_uri"));
    callback.searchParams.set(
      "state",
      scenario === "wrong state" ? "wrong" : params.get("state"),
    );
    callback.searchParams.set("code", code);
    if (scenario === "wrong host") callback.hostname = "other.test";
    if (scenario === "expired relay") vars.EXPIRES = "1";
    if (scenario === "query token")
      callback.searchParams.set("access_token", "never-output");
    const response = await relay.fetch(new Request(callback), vars);
    const page = await response.text();
    const sealed = page.match(/<textarea [^>]+>([^<]+)<\/textarea>/)?.[1];
    assert.equal(page.includes(code), false);
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (
      ["wrong host", "wrong state", "expired relay", "query token"].includes(
        scenario,
      )
    ) {
      assert.equal(response.status, 400);
      assert.equal(exchanges, 0);
      return;
    }
    assert.equal(response.status, 200);
    if (scenario === "valid") {
      assert.equal(await flow.complete(sealed, secret), "verified-owner");
    } else {
      await assert.rejects(
        flow.complete(
          scenario === "tampered" ? "bad" : sealed,
          scenario === "wrong secret" ? "wrong" : secret,
        ),
        {
          message: {
            nonce: "NONCE",
            issuer: "CLAIMS",
            aud: "CLAIMS",
            expired: "TIME",
            signature: "SIGNATURE_OR_JWKS",
            jwks: "JWKS_HTTP_503",
            azp: "CLAIMS",
            "wrong secret": "TOKEN_HTTP_401_invalid_client",
            tampered: "RELAY_SHAPE",
            redirect: "TOKEN_HTTP_302",
          }[scenario],
        },
      );
    }
    await assert.rejects(flow.complete(sealed, secret));
    assert.equal(exchanges, scenario === "tampered" ? 0 : 1);
  });
}
test("rejects production name and foreign issuer before networking", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  await assert.rejects(prepare("orqst8.sandbox.workers.dev"));
  const check = await prepare(host);
  await assert.rejects(check.launch("https://wrong.test", client));
});

test("production-format relay bundle runs on workerd without service bindings", async () => {
  const { Miniflare } = await import("miniflare");
  const { build } = await import("esbuild");
  const bundle = await build({
    entryPoints: ["scripts/access-relay.mjs"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  const { config } = await prepare(host);
  const state = randomBytes(32).toString("hex");
  config.vars.STATE_HASH = createHash("sha256").update(state).digest("hex");
  const mf = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: config.compatibility_date,
    bindings: config.vars,
    logRequests: false,
  });
  try {
    const url =
      config.vars.ORIGIN +
      "/auth/callback?state=" +
      state +
      "&code=synthetic-code";
    const r = await mf.dispatchFetch(url);
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.match(text, /<textarea [^>]+>[\w.-]+<\/textarea>/);
    const nonce = text.match(/<script nonce="([a-f0-9-]+)">/)?.[1];
    assert.ok(nonce);
    const policy = r.headers.get("content-security-policy");
    assert.ok(policy.includes("default-src 'none'"));
    assert.ok(policy.includes("script-src 'nonce-" + nonce + "'"));
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    assert.ok(text.includes('history.replaceState(null,"","/done")'));
    assert.ok(text.includes('navigator.clipboard.writeText(field.value)'));
    assert.ok(text.includes('field.setSelectionRange(0, field.value.length)'));
    assert.ok(!text.includes(state) && !text.includes("synthetic-code"));
    assert.equal(
      (await mf.dispatchFetch(config.vars.ORIGIN + "/api/commands")).status,
      400,
    );
  } finally {
    await mf.dispose();
  }
});
