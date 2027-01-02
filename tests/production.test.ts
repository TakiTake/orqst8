import snapshot from "../demo.snapshot.json";
import { parseSettings } from "../packages/core/oidc";
import { beforeAll, afterAll, expect, it } from "vitest";
import { Miniflare, Response } from "miniflare";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const origin = "https://console.test",
  issuer = "https://issuer.test";
const config = {
  origin,
  issuer,
  authorization_endpoint: issuer + "/authorize",
  token_endpoint: issuer + "/token",
  jwks_uri: issuer + "/keys",
  client: "web",
  secret: randomUUID().replaceAll("-", ""),
  owner: "human",
  machineAudience: "inbox",
};
const now = Math.floor(Date.now() / 1000);
const key = await generateKeyPair("RS256"),
  other = await generateKeyPair("RS256");
const jwk = {
  ...(await exportJWK(key.publicKey)),
  kid: "sign",
  alg: "RS256",
  use: "sig",
};
function sign(payload: Record<string, unknown>, typ: string, invalid = false) {
  return new SignJWT({ iss: issuer, iat: now, exp: now + 600, ...payload })
    .setProtectedHeader({ alg: "RS256", kid: "sign", typ })
    .sign(invalid ? other.privateKey : key.privateKey);
}
let mf: Miniflare, db: D1Database, nonce: string, challenge: string;
const post = (path: string, cookie = "", site = origin, type = "whoami") =>
  mf.dispatchFetch(origin + path, {
    method: "POST",
    redirect: "manual",
    headers: { origin: site, cookie, "content-type": "application/json" },
    body: JSON.stringify({ type }),
  });
beforeAll(async () => {
  const bundle = await build({
    entryPoints: ["apps/api-worker/src/production.ts"],
    define: { ORQ_DESIRED: JSON.stringify(JSON.stringify({...snapshot,sha:"a".repeat(40)})) },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  expect(bundle.outputFiles[0].text).not.toContain("DEV_TOKENS");
  const disabled = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-08-01",
    d1Databases: ["DB"],
    bindings: { ORQ_ENV: "production", OIDC_CONFIG: "{}" },
  });
  try {
    for (const path of ["/", "/auth/callback", "/api/inbox"]) {
      const response = await disabled.dispatchFetch(origin + path);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, code: "unavailable" });
    }
    for (const [raw, code] of [
      ["{}", "config_empty"],
      ["", "config_missing"],
      ["{invalid", "config_json"],
      [JSON.stringify({secret: "never-output"}), "config_shape"],
    ]) {
      await disabled.setOptions({
        modules: true,
        script: bundle.outputFiles[0].text,
        compatibilityDate: "2026-08-01",
        d1Databases: ["DB"],
        bindings: { ORQ_ENV: "production", OIDC_CONFIG: raw },
      });
      const response = await disabled.dispatchFetch(origin + "/auth/diagnostic");
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ ok: false, code });
    }
  } finally {
    await disabled.dispose();
  }
  mf = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-08-01",
    d1Databases: ["DB"],
    bindings: { ORQ_ENV: "production", OIDC_CONFIG: JSON.stringify(config) },
    outboundService: async (req: import("miniflare").Request) => {
      if (req.url === config.jwks_uri) return Response.json({ keys: [jwk] });
      if (req.url !== config.token_endpoint)
        return new Response(null, { status: 404 });
      const params = new URLSearchParams(await req.text());
      if (
        createHash("sha256")
          .update(params.get("code_verifier")!)
          .digest("base64url") !== challenge ||
        params.get("redirect_uri") !== origin + "/auth/callback" ||
        req.headers.get("authorization") !==
          "Basic " + btoa("web:" + config.secret)
      )
        return new Response(null, { status: 400 });
      const code = params.get("code");
      const id_token = await sign(
        {
          aud: "web",
          sub: code === "wrong" ? "stranger" : "human",
          nonce: code === "nonce" ? "incorrect" : nonce,
        },
        "JWT",
        code === "signature",
      );
      return Response.json({
        id_token,
        access_token: randomUUID(),
        token_type: "Bearer",
      });
    },
  });
  db = await mf.getD1Database("DB");
  for (const file of ["0001_core", "0002_identity","0003_demo"]) {
    const sql = await readFile("infra/migrations/" + file + ".sql", "utf8");
    for (const statement of sql
      .replace(/^--.*$/gm, "")
      .trim()
      .split(/(?<=;)\n(?=CREATE)/))
      await db.prepare(statement).run();
  }
  await db.prepare("INSERT INTO runtime_config VALUES(1,'rev',0)").run();
  await db.prepare("INSERT INTO agents VALUES('bot',1,1)").run();
  await db
    .prepare("INSERT INTO projects VALUES('demo','Demo','public',1,5)")
    .run();
  await db
    .prepare(`INSERT INTO members VALUES('demo','bot','["task:read"]')`)
    .run();
  await db
    .prepare(
      "INSERT INTO machine_grants VALUES(?,'robot','service','bot','demo',?,?,'rev',1)",
    )
    .bind(issuer, now - 1, now + 800)
    .run();
}, 30000);
afterAll(async () => mf?.dispose());

async function login(code: string) {
  const res = await post("/auth/login");
  expect(res.status).toBe(303);
  const target = new URL(res.headers.get("location")!);
  expect(target.searchParams.get("code_challenge_method")).toBe("S256");
  nonce = target.searchParams.get("nonce")!;
  challenge = target.searchParams.get("code_challenge")!;
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const state = target.searchParams.get("state");
  const callback = () =>
    mf.dispatchFetch(
      origin +
        "/auth/callback?code=" +
        code +
        "&state=" +
        (code === "state" ? "bad" : state),
      { headers: { cookie }, redirect: "manual" },
    );
  return { response: await callback(), callback };
}
it.each(["signature", "wrong", "nonce", "state"])(
  "rejects bad owner %s",
  async (code) => {
    expect((await login(code)).response.status).toBe(401);
  },
);
it("binds a one-time callback, checks origin and revokes the session", async () => {
  const { response, callback } = await login("good");
  expect(response.status).toBe(303);
  expect((await callback()).status).toBe(401);
  const header = response.headers
    .getSetCookie()
    .find((h) => h.startsWith("__Host-orq-session="))!;
  for (const flag of ["Secure", "HttpOnly", "SameSite=Lax"])
    expect(header).toContain(flag);
  const cookie = header.split(";")[0];
  expect(
    (await post("/api/commands", cookie, "https://elsewhere.test")).status,
  ).toBe(403);
  expect(await (await post("/api/commands", cookie)).json()).toEqual({
    ok: true,
    value: { id: "owner", kind: "human" },
  });
  expect((await post("/api/commands", "", origin, "config.plan")).status).toBe(401);
  expect((await post("/api/commands", cookie, "https://elsewhere.test", "config.plan")).status).toBe(403);
  expect(await (await post("/api/commands", cookie, origin, "config.plan")).json()).toMatchObject({value:{status:"blocked"}});
  expect((await post("/auth/logout", cookie)).status).toBe(204);
  expect((await post("/api/commands", cookie)).status).toBe(401);
});

const machine = {
  sub: "robot",
  client_id: "service",
  aud: "inbox",
  scope: "task:read",
  jti: randomUUID(),
};
const inbox = (token: string, project = "demo") =>
  mf.dispatchFetch(origin + "/api/inbox?project=" + project, {
    headers: { Authorization: "Bearer " + token },
  });
it("denies invalid access tokens and unbound clients", async () => {
  for (const change of [
    { iss: origin },
    { aud: "web" },
    { exp: now - 1 },
    { iat: now + 120 },
    { scope: "admin" },
    { exp: now + 1200 },
  ]) {
    expect(
      (await inbox(await sign({ ...machine, ...change }, "at+jwt"))).status,
    ).toBe(401);
  }
  expect((await inbox(await sign(machine, "JWT"))).status).toBe(401);
  expect((await inbox(await sign(machine, "at+jwt", true))).status).toBe(401);
  expect(
    (await inbox(await sign({ ...machine, client_id: "other" }, "at+jwt")))
      .status,
  ).toBe(403);
});
it("rechecks project, membership, pause and grant on each access", async () => {
  const token = await sign(machine, "at+jwt");
  expect((await inbox(token)).status).toBe(200);
  await db.prepare("INSERT INTO agents VALUES('second',1,1)").run();
  for (const id of ["bot", "second"]) {
    await db
      .prepare(
        `INSERT INTO tasks(id,project_id,assignee_id,creator_id,title,status,
      created_at,updated_at,actor_id,action,idem_key,request_digest)
      VALUES(?,'demo',?,'owner','assignment','queued',1,1,'owner','task.create',?,?)`,
      )
      .bind(id, id, randomUUID(), randomUUID())
      .run();
  }
  expect(await (await inbox(token)).json()).toEqual({
    tasks: [
      {
        agent: "bot",
        id: "bot",
        title: "assignment",
        status: "queued",
        version: 1,
      },
    ],
  });
  expect((await inbox(token, "other")).status).toBe(403);
  await db.prepare("UPDATE runtime_config SET revision='changed'").run();
  expect((await inbox(token)).status).toBe(403);
  await db.prepare("UPDATE runtime_config SET revision='rev'").run();
  await db.prepare("UPDATE projects SET classification='restricted'").run();
  expect((await inbox(token)).status).toBe(403);
  await db.prepare("UPDATE projects SET classification='public'").run();
  await db.prepare("UPDATE runtime_config SET paused=1").run();
  expect((await inbox(token)).status).toBe(403);
  await db.prepare("UPDATE runtime_config SET paused=0").run();
  await db.prepare("UPDATE members SET permissions='[]'").run();
  expect((await inbox(token)).status).toBe(403);
  await db.prepare(`UPDATE members SET permissions='["task:read"]'`).run();
  expect((await inbox(token)).status).toBe(200);
  await db.prepare("UPDATE machine_grants SET enabled=0").run();
  expect((await inbox(token)).status).toBe(403);
});

it("rejects incomplete, insecure or ambiguous provider configuration", () => {
  for (const patch of [
    { secret: "" },
    { owner: undefined },
    { issuer: "http://issuer.test" },
    { jwks_uri: "https://user@issuer.test/keys" },
    { machineAudience: config.client },
    { origin: origin + "/" },
  ])
    expect(() =>
      parseSettings(JSON.stringify({ ...config, ...patch })),
    ).toThrow();
});
it("refuses another host, cross-origin login and local bearer credentials", async () => {
  expect(
    (await mf.dispatchFetch("https://another.test/api/inbox")).status,
  ).toBe(403);
  expect((await post("/auth/login", "", "https://another.test")).status).toBe(
    403,
  );
  expect((await inbox("a".repeat(43))).status).toBe(401);
  expect((await post("/api/commands")).status).toBe(401);
});

it("keeps the diagnostic path closed with valid settings", async () => {
  expect((await mf.dispatchFetch(origin + "/auth/diagnostic")).status).toBe(404);
});
