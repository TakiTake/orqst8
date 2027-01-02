import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import * as oauth from "oauth4webapi";
import { sha256, type Env } from "../../../packages/core/shared";
import { command } from "./command-route";

import { parseSettings, type Settings } from "../../../packages/core/oidc";
type Production = Env & { OIDC_CONFIG: string };
const app = new Hono<{
  Bindings: Production;
  Variables: { settings: Settings };
}>();
const now = () => Math.floor(Date.now() / 1000);
const session = "__Host-orq-session";
const flow = "__Host-orq-flow";
const cookie = {
  secure: true,
  httpOnly: true,
  sameSite: "Lax",
  path: "/",
} as const;
// Reuse the library's bounded JWKS cache only for the same pinned metadata.
let metadata: oauth.AuthorizationServer | undefined;
function server(s: Settings) {
  if (
    metadata?.issuer !== s.issuer ||
    metadata.jwks_uri !== s.jwks_uri ||
    metadata.token_endpoint !== s.token_endpoint
  )
    metadata = {
      issuer: s.issuer,
      token_endpoint: s.token_endpoint,
      jwks_uri: s.jwks_uri,
    };
  return metadata;
}
const client = (s: Settings): oauth.Client => ({
  client_id: s.client,
  id_token_signed_response_alg: "RS256",
  [oauth.clockTolerance]: 0,
});
const transport = {
  [oauth.customFetch]: (url: string, options: RequestInit) =>
    fetch(url, {
      ...options,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    }),
};
// Include the configuration in lookups so client/owner changes invalidate old cookies.
const digest = (env: Production, value: string) =>
  sha256(JSON.stringify([env.OIDC_CONFIG, value]));

app.onError((_, c) => c.json({ ok: false, code: "unavailable" }, 503));
app.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Content-Type-Options", "nosniff");
  if (c.env.ORQ_ENV !== "production" || !c.env.DB) return c.body(null, 503);
  let s: Settings;
  try {
    s = parseSettings(c.env.OIDC_CONFIG);
  } catch {
    // No new successful route. Only classify configuration failure for this probe.
    if (c.req.method !== "GET" || c.req.path !== "/auth/diagnostic")
      return c.json({ ok: false, code: "unavailable" }, 503);
    const raw = c.env.OIDC_CONFIG;
    let code = "config_missing";
    if (typeof raw === "string" && raw.length) {
      try {
        const value = JSON.parse(raw);
        code = value && typeof value === "object" && !Array.isArray(value) &&
          Object.keys(value).length === 0 ? "config_empty" : "config_shape";
      } catch {
        code = "config_json";
      }
    }
    return c.json({ ok: false, code }, 503);
  }
  if (s.origin !== new URL(c.req.url).origin) return c.body(null, 403);
  c.set("settings", s);
  c.header(
    "Content-Security-Policy",
    `default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${new URL(s.authorization_endpoint).origin}`,
  );
  if (c.req.method === "POST" && c.req.header("Origin") !== s.origin)
    return c.body(null, 403);
  await next();
});

app.post("/auth/login", async (c) => {
  const s = c.get("settings"),
    db = c.env.DB;
  const verifier = oauth.generateRandomCodeVerifier();
  const nonce = oauth.generateRandomNonce(),
    state = oauth.generateRandomState();
  const target = new URL(s.authorization_endpoint);
  target.search = new URLSearchParams({
    client_id: s.client,
    response_type: "code",
    scope: "openid",
    redirect_uri: s.origin + "/auth/callback",
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
  }).toString();
  await db.batch([
    db.prepare("DELETE FROM login_attempts WHERE expires<=?").bind(now()),
    db.prepare("DELETE FROM owner_sessions WHERE expires<=?").bind(now()),
    db
      .prepare("INSERT INTO login_attempts VALUES(?,?,?)")
      .bind(await digest(c.env, state + ":" + verifier), nonce, now() + 300),
  ]);
  setCookie(c, flow, verifier, { ...cookie, maxAge: 300 });
  return c.redirect(target.toString(), 303);
});

app.get("/auth/callback", async (c) => {
  const s = c.get("settings"),
    verifier = getCookie(c, flow),
    state = c.req.query("state");
  if (!verifier || !state) return c.body(null, 401);
  try {
    const attempt = await c.env.DB.prepare(
      "DELETE FROM login_attempts WHERE digest=? AND expires>? RETURNING nonce",
    )
      .bind(await digest(c.env, state + ":" + verifier), now())
      .first<{ nonce: string }>();
    if (!attempt) return c.body(null, 401);
    deleteCookie(c, flow, cookie);
    const as = server(s),
      rp = client(s);
    const params = oauth.validateAuthResponse(
      as,
      rp,
      new URL(c.req.url),
      state,
    );
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      rp,
      oauth.ClientSecretBasic(s.secret),
      params,
      s.origin + "/auth/callback",
      verifier,
      transport,
    );
    const tokens = await oauth.processAuthorizationCodeResponse(
      as,
      rp,
      response,
      {
        expectedNonce: attempt.nonce,
        requireIdToken: true,
      },
    );
    await oauth.validateApplicationLevelSignature(as, response, transport);
    const id = oauth.getValidatedIdTokenClaims(tokens);
    if (
      !id ||
      id.sub !== s.owner ||
      id.aud !== s.client ||
      (id.azp !== undefined && id.azp !== s.client) ||
      id.iat > now() ||
      id.iat < now() - 300 ||
      id.exp <= now()
    )
      return c.body(null, 401);
    const key = oauth.generateRandomState(),
      ttl = Math.min(900, id.exp - now());
    await c.env.DB.prepare("INSERT INTO owner_sessions VALUES(?,?)")
      .bind(await digest(c.env, key), now() + ttl)
      .run();
    setCookie(c, session, key, { ...cookie, maxAge: ttl });
    return c.redirect("/", 303);
  } catch {
    return c.body(null, 401);
  }
});

app.post("/auth/logout", async (c) => {
  const key = getCookie(c, session);
  if (key)
    await c.env.DB.prepare("DELETE FROM owner_sessions WHERE digest=?")
      .bind(await digest(c.env, key))
      .run();
  deleteCookie(c, session, cookie);
  return c.body(null, 204);
});

app.post("/api/commands", async (c) => {
  const key = getCookie(c, session);
  const valid =
    key &&
    !c.req.header("Authorization") &&
    (await c.env.DB.prepare(
      "SELECT 1 FROM owner_sessions WHERE digest=? AND expires>?",
    )
      .bind(await digest(c.env, key), now())
      .first());
  return command(c, valid ? { kind: "human", id: "owner" } : null);
});

// One statement checks current policy and returns only this machine's assignments.
app.get("/api/inbox", async (c) => {
  const s = c.get("settings"),
    audience = s.machineAudience;
  if (
    typeof audience !== "string" ||
    !audience.trim() ||
    audience === s.client ||
    c.req.header("Cookie") ||
    !/^Bearer [\w.-]+$/i.test(c.req.header("Authorization") ?? "")
  )
    return c.body(null, 401);
  const claims = await oauth
    .validateJwtAccessToken(server(s), c.req.raw, audience, {
      ...transport,
      signingAlgorithms: ["RS256"],
      [oauth.clockTolerance]: 0,
    })
    .catch(() => null);
  if (
    !claims ||
    claims.aud !== audience ||
    claims.client_id === s.client ||
    claims.sub === s.owner ||
    !claims.sub ||
    !claims.client_id ||
    !claims.jti ||
    claims.iat > now() ||
    claims.exp - claims.iat > 900 ||
    typeof claims.scope !== "string" ||
    !claims.scope.split(" ").includes("task:read")
  )
    return c.body(null, 401);
  const rows = await c.env.DB.prepare(
    `
    SELECT g.agent,t.id,t.title,t.status,t.version
    FROM machine_grants g JOIN agents a ON a.id=g.agent AND a.enabled=1
    JOIN runtime_config r ON r.singleton=1 AND r.paused=0 AND r.revision=g.revision
    JOIN projects p ON p.id=g.project AND p.classification='public'
    JOIN members m ON m.agent_id=g.agent AND m.project_id=g.project
    LEFT JOIN tasks t ON t.project_id=g.project AND t.assignee_id=g.agent
    WHERE g.issuer=? AND g.subject=? AND g.client=? AND g.project=? AND g.enabled=1
      AND g.valid_from<=? AND g.expires>unixepoch() AND ?>unixepoch()
      AND EXISTS(SELECT 1 FROM json_each(m.permissions) WHERE value='task:read')
    ORDER BY t.created_at DESC LIMIT 20`,
  )
    .bind(
      s.issuer,
      claims.sub,
      claims.client_id,
      c.req.query("project") ?? "",
      claims.iat,
      claims.exp,
    )
    .all();
  if (!rows.results.length) return c.body(null, 403);
  return c.json({ tasks: rows.results.filter((row) => row.id !== null) });
});
app.all("/api/*", (c) => c.body(null, 404));
app.all("/auth/*", (c) => c.body(null, 404));
app.get("*", (c) => c.env.ASSETS.fetch(new Request(c.req.url)));
export default app;
