import { describe, beforeEach, afterEach, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import snapshot from "../demo.snapshot.json";

const sha = "c".repeat(40),
  owner = "a".repeat(64),
  agent = "b".repeat(64);
const echo = (jwt: string) => ({ cookie: "CF_Authorization=" + jwt });
const issuer = "https://test.cloudflareaccess.com";
const email = "owner@example.invalid",
  client = "synthetic.access";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const subject = hash([issuer, agent, client].join("\n"));
const host = (human: boolean) =>
  "trial-orqst8-sandbox" + (human ? "" : "-agent") + ".test.workers.dev";
let mf: Miniflare, db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
let pair: Awaited<ReturnType<typeof generateKeyPair>>;
beforeEach(async () => {
  pair = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(pair.publicKey)),
    kid: "one",
    alg: "RS256",
  };
  const workers = await Promise.all(
    [true, false].map(async (human) => {
      const name = human ? "owner" : "agent";
      // Simulate only the Access runtime context. Actual JWT/JWKS verification stays intact.
      const code = await build({
        stdin: {
          contents: `import app from "./apps/sandbox/${name}.ts";
 export default {fetch(req,env){const aud=req.headers.get("test-aud");return app.fetch(req,env,aud?{access:{aud}}:{})}}`,
          resolveDir: process.cwd(),
        },
        bundle: true,
        write: false,
        format: "esm",
        define: {
          ORQ_DESIRED: JSON.stringify(JSON.stringify({ ...snapshot, sha })),
        },
      });
      return {
        name,
        routes: [host(human) + "/*"],
        modules: true as const,
        script: code.outputFiles[0].text,
        compatibilityDate: "2026-08-01",
        d1Databases: { DB: "sandbox" },
        bindings: {
          HOST: host(human),
          TEAM: "test",
          AUD: human ? owner : agent,
          OWNER_HASH: hash(email),
          SERVICE_HASH: subject,
        },
        outboundService: async (req: import("miniflare").Request) =>
          req.url === issuer + "/cdn-cgi/access/certs"
            ? Response.json({ keys: [jwk] })
            : Response.error(),
      };
    }),
  );
  mf = new Miniflare({ workers });
  db = await mf.getD1Database("DB", "owner");
  for (const file of [
    "migrations/0001_core",
    "migrations/0002_identity",
    "migrations/0003_demo",
    "sandbox/0004_agent_window",
  ]) {
    for (const sql of readFileSync("infra/" + file + ".sql", "utf8")
      .replace(/^--.*$/gm, "")
      .trim()
      .split(/(?<=;)\n(?=CREATE)/))
      await db.prepare(sql).run();
  }
  await db.prepare("INSERT INTO runtime_config VALUES(1,'bootstrap',1)").run();
}, 30000);
afterEach(async () => {
  await mf?.dispose();
});
async function request(
  human: boolean,
  op: string,
  args = {},
  overrides = {},
  aud = "",
  bad = false,
  missing = false,
  extra: (jwt: string) => Record<string, string> = () => ({}),
) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({
    iss: issuer,
    aud: [human ? owner : agent],
    iat: now,
    exp: now + 60,
    type: "app",
    ...(human ? { email, sub: "human" } : { common_name: client, sub: "" }),
    ...overrides,
  })
    .setProtectedHeader({ alg: "RS256", kid: "one" })
    .sign(bad ? (await generateKeyPair("RS256")).privateKey : pair.privateKey);
  const origin = "https://" + host(human);
  const worker = { fetch: mf.dispatchFetch.bind(mf) };
  const r = await worker.fetch(origin + "/" + (human ? "" : op), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "test-aud": aud,
      ...(missing ? {} : { "Cf-Access-Jwt-Assertion": jwt }),
      ...(human ? { origin } : {}),
      ...extra(jwt),
    },
    body: JSON.stringify(human ? { op, ...args } : args),
  });
  return {
    status: r.status,
    value: r.ok ? ((await r.json()) as any).value : null,
  };
}
async function checkContext(
  human: boolean,
  op: string,
  expected: string,
  other: string,
) {
  for (const context of ["", expected]) {
    expect((await request(human, op, {}, {}, context)).status).toBe(200);
    expect(
      (await request(human, op, {}, {}, context, false, true)).status,
    ).toBe(403);
    expect((await request(human, op, {}, {}, context, true)).status).toBe(403);
  }
  expect((await request(human, op, {}, {}, other)).status).toBe(403);
  expect(
    (await request(human, op, {}, { iss: "https://other.invalid" })).status,
  ).toBe(403);
}
async function migrate() {
  const sql = readFileSync("infra/sandbox/0005_reissue.sql", "utf8")
    .replace(/^--.*$/gm, "")
    .trim();
  for (const q of sql.split(/(?<=;)\n(?=CREATE|INSERT|DROP)/))
    await db.prepare(q).run();
}
async function control(
  op: string,
  args: Record<string, unknown> = {},
): Promise<any> {
  if (op === "issue" || op === "resume")
    args = { epoch: (await control("inspect")).epoch, ...args };
  const r = await request(true, op, args);
  expect(r.status, op).toBe(200);
  if (op === "issue") await new Promise((resolve) => setTimeout(resolve, 1050));
  return r.value;
}
describe("fresh grants", () => {
  beforeEach(migrate);
  it("requires a verified assertion with or without matching context", async () => {
    for (const claims of [
      { email: "elsewhere" },
      { aud: owner },
      { sub: "" },
      { common_name: client },
      { aud: [agent] },
      { aud: [owner, agent] },
      { iss: "https://elsewhere.invalid" },
      { exp: 1 },
      { type: "org" },
    ]) {
      expect((await request(true, "inspect", {}, claims)).status).toBe(403);
    }
    await checkContext(true, "inspect", owner, agent);
    expect((await request(true, "inspect", {}, {}, owner, true)).status).toBe(
      403,
    );
  });

  it("checks the service assertion before the invalid inbox preflight and requires exact cookie equality", async () => {
    const check = (claims = {}, extra = echo, bad = false, missing = false) =>
      request(
        false,
        "inbox",
        { preflight: true },
        { aud: agent, ...claims },
        "",
        bad,
        missing,
        extra,
      );
    for (const aud of [agent, [agent]]) {
      expect((await check({ aud })).status).toBe(400);
      expect(
        (await request(false, "inbox", { preflight: true }, { aud })).status,
      ).toBe(400);
    }
    for (const claims of [
      { aud: [agent, agent] },
      { aud: [agent, owner] },
      { aud: owner },
      { aud: [] },
      { aud: null },
      { exp: 1 },
      { iat: 1 },
      { sub: "user" },
      { email },
      { common_name: "invalid" },
      { type: "org" },
    ]) {
      expect((await check(claims)).status).toBe(403);
    }
    for (const extra of [
      (jwt: string) => ({ cookie: echo(jwt).cookie + "; " + echo(jwt).cookie }),
      (jwt: string) => ({ cookie: echo(jwt).cookie + "; other=1" }),
      (jwt: string) => ({ cookie: "other=" + jwt }),
      (jwt: string) => ({ cookie: echo(jwt).cookie + "x" }),
      (jwt: string) => ({
        cookie: echo(jwt).cookie,
        Origin: "https://example.invalid",
      }),
      (jwt: string) => ({
        cookie: echo(jwt).cookie,
        Authorization: "Bearer untrusted",
      }),
      () => ({ cookie: "CF_Authorization=" }),
      () => ({
        cookie: "CF_Authorization=bad",
        "Cf-Access-Jwt-Assertion": "bad",
      }),
    ]) {
      expect((await check({}, extra)).status).toBe(403);
    }
    expect((await check({}, echo, true)).status).toBe(403);
    expect((await check({}, echo, false, true)).status).toBe(403);
    expect(
      await db.prepare("SELECT count(*) n FROM agent_window").first("n"),
    ).toBe(0);
  }, 30000);
  it("runs one bounded sandbox task over HTTP, fences stale grants and replays", async () => {
    const { plan } = await control("inspect");
    expect(plan.status).toBe("create");
    expect(
      (
        await request(true, "apply", {
          sha: "0".repeat(40),
          contentHash: plan.contentHash,
        })
      ).status,
    ).toBe(403);
    await control("apply", { sha, contentHash: plan.contentHash });
    await control("resume");
    const task = (await control("create")).id;
    expect((await request(false, "claim", { task })).status).toBe(403);
    expect((await request(true, "issue", { task })).status).toBe(403);
    await control("pause");
    await control("issue", { task });
    expect((await request(false, "inbox")).status).toBe(403);
    await control("resume");
    for (const claims of [
      { sub: "user" },
      { common_name: "other.access" },
      { common_name: "other.access", aud: agent },
      { email },
      { iat: 1 },
      { type: "org" },
      { aud: [owner] },
      { exp: 1 },
    ]) {
      expect((await request(false, "inbox", {}, claims)).status).toBe(403);
    }
    expect((await request(false, "claim", { task: randomUUID() })).status).toBe(
      403,
    );
    expect((await request(false, "resume")).status).toBe(403);
    expect(
      (await request(false, "claim", { task, project: "other" })).status,
    ).toBe(400);
    await checkContext(false, "inbox", agent, owner);
    const claims = await Promise.all([
      request(false, "claim", { task }),
      request(false, "claim", { task }),
    ]);
    expect(claims[0].status).toBe(200);
    expect(claims[0].value.lease).toBeTruthy();
    expect(claims[1]).toEqual(claims[0]);
    expect(
      (await request(false, "start", { task, lease: randomUUID() })).status,
    ).toBe(409);
    const server = createServer(async (req, res) => {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      if (!req.headers["cf-access-client-id"]) {
        res.writeHead(403, { "Content-Type": "text/html" }).end();
        return;
      }
      if (
        req.headers["cf-access-client-id"] !== client ||
        req.headers["cf-access-client-secret"] !== "dummy" ||
        req.headers.authorization ||
        req.headers.cookie
      ) {
        res.writeHead(403).end();
        return;
      }
      const r = await request(
        false,
        req.url!.slice(1),
        JSON.parse(Buffer.concat(parts).toString()),
        { aud: agent },
        "",
        false,
        false,
        echo,
      );
      res
        .writeHead(r.status, { "Content-Type": "application/json" })
        .end(
          JSON.stringify(
            r.status === 400
              ? { ok: false }
              : { ok: r.status === 200, value: r.value },
          ),
        );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const port = (server.address() as { port: number }).port;
      const { stdout } = await promisify(execFile)("python3", [
        "-c",
        `import runpy,json,http.client
from unittest.mock import patch
app=runpy.run_path("scripts/sandbox.py")
def read(p):
 return json.dumps(dict(previews=dict(vars=dict(HOST="${host(false)}",TEAM="test",AUD="${agent}",SERVICE_HASH="${subject}"))))
with patch("pathlib.Path.read_text",read),patch("getpass.getpass",side_effect=["test","${client}","dummy"]*2),patch("http.client.HTTPSConnection",lambda host,timeout: http.client.HTTPConnection("127.0.0.1",${port},timeout=timeout)):
 app["run"](True)
 app["run"]()`,
      ]);
      expect(stdout.trim().split("\n")).toEqual([
        "ANONYMOUS_403_NON_JSON",
        "SERVICE_400_JSON",
        "inbox OK",
        "claim OK",
        "start OK",
        "message OK",
        "submit OK",
      ]);
    } finally {
      server.close();
    }
    const result = await control("inspect");
    expect(result.tasks[0]).toMatchObject({
      status: "review",
      version: 4,
      result: "ORQ-DEMO-1 OK",
    });
    expect(result.messages).toHaveLength(1);
    const submit = { task, lease: claims[0].value.lease };
    expect((await request(false, "submit", submit)).status).toBe(200);
    expect(
      (await request(false, "submit", { task, lease: randomUUID() })).status,
    ).toBe(409);
    await control("approve", { task });
    expect((await control("inspect")).tasks[0].status).toBe("succeeded");
    await control("pause");
    expect((await request(true, "resume")).status).toBe(403);
    await expect(
      db.prepare("UPDATE runtime_config SET paused=0").run(),
    ).rejects.toThrow();
    expect((await request(false, "submit", submit)).status).toBe(403);
    await expect(
      db.prepare("UPDATE trial_grants SET revoked=0").run(),
    ).rejects.toThrow();
    await expect(
      db.prepare("DELETE FROM trial_grants").run(),
    ).rejects.toThrow();
    await control("pause");
  }, 30000);
});
async function setup() {
  const { plan } = await control("inspect");
  await control("apply", { sha, contentHash: plan.contentHash });
  await control("resume");
  const task = (await control("create")).id;
  await control("pause");
  return task;
}
describe("time and races", () => {
  beforeEach(migrate);
  it("rejects an expired window even with a fresh valid JWT", async () => {
    const task = await setup();
    await db
      .prepare(
        "INSERT INTO trial_grants VALUES((SELECT epoch+2 FROM trial_control),?,?,'demo-sandbox','demo-cli',?,unixepoch(),unixepoch()+2,0,0)",
      )
      .bind(subject, sha, task)
      .run();
    await db.prepare("UPDATE runtime_config SET paused=0").run();
    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect((await request(false, "claim", { task })).status).toBe(403);
    expect((await control("inspect")).tasks[0].version).toBe(1);
  });
  it("serializes revoke against a mutation and denies every later replay", async () => {
    const task = await setup();
    await control("issue", { task });
    await control("resume");
    const {
      value: { lease },
    } = await request(false, "claim", { task });
    const [start] = await Promise.all([
      request(false, "start", { task, lease }),
      db.prepare("UPDATE trial_grants SET revoked=1").run(),
    ]);
    expect([200, 403]).toContain(start.status);
    expect((await request(false, "start", { task, lease })).status).toBe(403);
    expect((await request(false, "submit", { task, lease })).status).toBe(403);
    expect((await control("inspect")).tasks[0].version).toBe(
      start.status === 200 ? 3 : 2,
    );
  });
  it("enforces lease time and the window request ceiling", async () => {
    const task = await setup();
    await control("issue", { task });
    await control("resume");
    const {
      value: { lease },
    } = await request(false, "claim", { task });
    await db
      .prepare("UPDATE tasks SET lease_until=0,idem_key='simulate-expiry'")
      .run();
    expect((await request(false, "start", { task, lease })).status).toBe(409);
    for (let i = 0; i < 22; i++)
      expect((await request(false, "inbox")).status).toBe(200);
    expect((await request(false, "inbox")).status).toBe(403);
  });
  it("serializes issue and stop, retains history and permanently blocks used grants", async () => {
    const task = await setup();
    const { epoch } = await control("inspect");
    const issue = () => request(true, "issue", { task, epoch });
    const results = await Promise.all([issue(), issue()]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 403]);
    await control("pause");
    expect((await issue()).status).toBe(403);
    const next = (await control("inspect")).epoch;
    await Promise.all([
      request(true, "issue", { task, epoch: next }),
      control("pause"),
    ]);
    expect((await control("inspect")).eligible).toBe(1);
    await control("issue", { task });
    await control("resume");
    expect(
      (
        await request(
          false,
          "inbox",
          {},
          { iat: Math.floor(Date.now() / 1000) - 3 },
        )
      ).status,
    ).toBe(403);
    expect((await request(false, "inbox")).status).toBe(200);
    await control("pause");
    const state = await control("inspect");
    expect(state.eligible).toBe(0);
    expect(
      (await request(true, "issue", { task, epoch: state.epoch })).status,
    ).toBe(403);
    await expect(
      db.prepare("UPDATE trial_grants SET expires=expires+1").run(),
    ).rejects.toThrow();
    await expect(
      db.prepare("UPDATE trial_grants SET requests=0").run(),
    ).rejects.toThrow();
  }, 30000);
});
it.each([true, false])(
  "upgrades a closed #18 grant without touching original evidence (revoked=%s)",
  async (revoked) => {
    const task = randomUUID();
    const run = async (q: string, ...args: string[]) =>
      db
        .prepare(q)
        .bind(...args)
        .run();
    await run("UPDATE runtime_config SET revision=?", sha);
    await run(
      "INSERT INTO demo_registration VALUES(1,?,?,unixepoch())",
      sha,
      snapshot.contentHash,
    );
    const project = snapshot.documents[2].spec;
    await run(
      "INSERT INTO projects VALUES('demo-sandbox',?,'public',1,5)",
      project.displayName!,
    );
    await run("INSERT INTO agents VALUES('demo-cli',1,1)");
    await run(
      "INSERT INTO members VALUES('demo-sandbox','demo-cli',?)",
      JSON.stringify(snapshot.documents[0].spec.roles!.developer.allow),
    );
    await run(
      "INSERT INTO tasks(id,project_id,assignee_id,creator_id,title,status,created_at,updated_at,actor_id,action,idem_key,request_digest) VALUES(?,'demo-sandbox','demo-cli','owner','ORQ-DEMO-1','queued',1,1,'owner','task.create','one-demo','synthetic')",
      task,
    );
    await run(
      "INSERT INTO agent_window VALUES(1,?,?,'demo-sandbox','demo-cli',?,unixepoch(),unixepoch()+1,0,0)",
      subject,
      sha,
      task,
    );
    if (revoked) await run("UPDATE agent_window SET revoked=1");
    else await new Promise((resolve) => setTimeout(resolve, 1100));
    const legacy = () => db.prepare("SELECT * FROM agent_window").first();
    const old = await legacy();
    await migrate();
    expect((await control("inspect")).eligible).toBe(1);
    await expect(
      run("UPDATE agent_window SET requests=requests+1"),
    ).rejects.toThrow();
    await expect(run("SELECT * FROM active_window")).rejects.toThrow();
    await expect(
      run(
        "INSERT INTO trial_grants VALUES(2,?,?,'demo-sandbox','demo-cli',?,unixepoch(),unixepoch()+600,0,0)",
        hash("other"),
        sha,
        task,
      ),
    ).rejects.toThrow();
    await control("issue", { task });
    await control("resume");
    expect(
      (
        await request(
          false,
          "inbox",
          {},
          { aud: agent },
          "",
          false,
          false,
          echo,
        )
      ).status,
    ).toBe(200);
    const lease = (
      await request(
        false,
        "claim",
        { task },
        { aud: agent },
        "",
        false,
        false,
        echo,
      )
    ).value.lease;
    for (const op of ["start", "message", "submit"])
      expect(
        (
          await request(
            false,
            op,
            { task, lease },
            { aud: agent },
            "",
            false,
            false,
            echo,
          )
        ).status,
      ).toBe(200);
    await control("approve", { task });
    expect((await control("inspect")).tasks[0].status).toBe("succeeded");
    await control("pause");
    expect(await legacy()).toEqual(old);
    expect(
      await db
        .prepare("SELECT count(*) n FROM audit WHERE action='window.issue'")
        .first("n"),
    ).toBe(2);
    expect((await control("inspect")).eligible).toBe(0);
  },
  30000,
);
