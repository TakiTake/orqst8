// Disposable, single-run scenario. No production config, persistent DB or external agent.
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { build } from "esbuild";
import { desired } from "./desired.mjs";

const sha = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const projectId = "demo-sandbox",
  agent = "demo-cli";
const tokens = Object.fromEntries(
  ["owner", agent].map((id) => [id, randomBytes(32).toString("base64url")]),
);
const bundle = await build({
  entryPoints: ["apps/api-worker/src/index.ts"],
  bundle: true,
  write: false,
  format: "esm",
  define: { ORQ_DESIRED: desired(sha) },
});
const mf = new Miniflare({
  modules: true,
  script: bundle.outputFiles[0].text,
  compatibilityDate: "2026-08-01",
  d1Databases: ["DB"],
  bindings: { ORQ_ENV: "local", DEV_TOKENS: JSON.stringify(tokens) },
});
function client(token) {
  return async (input, status = 200) => {
    const response = await mf.dispatchFetch("http://localhost/api/commands", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
    const data = await response.json();
    assert.equal(
      response.status,
      status,
      input.type + " " + (data.code ?? "ok"),
    );
    return data.value;
  };
}
const owner = client(tokens.owner),
  cli = client(tokens[agent]);
const write = (type, extra) => ({
  type,
  projectId,
  idempotencyKey: randomUUID(),
  ...extra,
});
const inbox = { type: "inbox.list", projectId };
try {
  const db = await mf.getD1Database("DB");
  const sql = (query, ...args) =>
    db
      .prepare(query)
      .bind(...args)
      .run();
  for (const name of ["0001_core", "0002_identity", "0003_demo"]) {
    for (const q of readFileSync("infra/migrations/" + name + ".sql", "utf8")
      .replace(/^--.*$/gm, "")
      .trim()
      .split(/(?<=;)\n(?=CREATE)/))
      await sql(q);
  }
  await sql("INSERT INTO runtime_config VALUES(1,'bootstrap',1)");
  const plan = await owner({ type: "config.plan" });
  assert.equal(plan.status, "create");
  const apply = {
    type: "config.apply",
    expectedRevision: plan.revision,
    sha,
    contentHash: plan.contentHash,
  };
  await owner({ ...apply, documents: [] }, 400);
  for (const bad of [
    { sha: "0".repeat(40) },
    { contentHash: "0".repeat(64) },
    { expectedRevision: "old" },
  ])
    await owner({ ...apply, ...bad }, 409);
  await sql(
    "CREATE TRIGGER reject_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'test'); END;",
  );
  await owner(apply, 409);
  assert.deepEqual(await owner({ type: "config.plan" }), plan);
  await sql("DROP TRIGGER reject_audit");
  const [first, replay] = await Promise.all([owner(apply), owner(apply)]);
  assert.deepEqual(first, replay);
  assert.equal(first.status, "registered");
  assert.equal(first.paused, 1);
  assert.equal((await owner({ type: "audit.list", projectId })).length, 1);
  await assert.rejects(
    sql(
      "INSERT INTO machine_grants VALUES('test','test','test',?,?,1,2,?,1)",
      agent,
      projectId,
      sha,
    ),
    /local demo only/,
  );
  console.log(
    "Owner applied once, paused. Rollback and machine grant denial OK.",
  );
  // Local grant lives only for this token and DB. Recheck on each agent write.
  await sql(
    "CREATE TABLE local_grant(digest TEXT PRIMARY KEY,revision TEXT,expires INTEGER)",
  );
  await sql(
    `CREATE VIEW active_demo AS SELECT g.digest FROM local_grant g JOIN runtime_config c ON c.revision=g.revision JOIN members m ON m.agent_id='demo-cli' AND m.project_id='demo-sandbox' WHERE c.paused=0 AND g.expires>unixepoch()`,
  );
  for (const [event, actor] of [
    ["UPDATE ON tasks", "actor_id"],
    ["INSERT ON messages", "sender_id"],
  ]) {
    await sql(
      `CREATE TRIGGER guard_${actor} BEFORE ${event} WHEN NEW.${actor}='demo-cli' AND (NEW.project_id!='demo-sandbox' OR NOT EXISTS(SELECT 1 FROM active_demo)) BEGIN SELECT RAISE(ABORT,'inactive'); END;`,
    );
  }
  const digest = createHash("sha256").update(tokens[agent]).digest("hex");
  await sql("INSERT INTO local_grant VALUES(?,?,unixepoch()+300)", digest, sha);
  await cli(inbox, 401);
  await owner({ type: "config.pause", paused: false });
  await cli(apply, 403);
  await cli({ ...inbox, projectId: "other" }, 403);
  const create = write("task.create", {
    title: "Check sample",
    assigneeId: agent,
  });
  await cli(create, 403);
  const { id: taskId } = await owner(create);
  assert.equal((await cli(inbox))[0].id, taskId);
  const claim = write("task.claim", { taskId, expectedVersion: 1 });
  const { leaseId } = await cli(claim);
  assert.equal((await cli(claim)).leaseId, leaseId);
  await cli({ ...claim, idempotencyKey: randomUUID() }, 409);
  const start = write("task.start", { taskId, leaseId, expectedVersion: 2 });
  await cli({ ...start, leaseId: "wrong" }, 409);
  await cli(start);
  await owner(write("message.send", { to: agent, body: "Ready?" }));
  const messages = { type: "messages.list", projectId };
  assert.equal((await cli(messages))[0].body, "Ready?");
  await cli(write("message.send", { to: "owner", body: "Ready" }));
  assert.ok(
    (await owner(messages)).some(
      (m) => m.sender_id === agent && m.body === "Ready",
    ),
  );
  await cli(
    write("task.submit", {
      taskId,
      leaseId,
      expectedVersion: 3,
      result: "Sample OK",
    }),
  );
  assert.equal((await owner(inbox))[0].result, "Sample OK");
  const review = write("review.submit", {
    taskId,
    expectedVersion: 4,
    verdict: "approve",
  });
  await cli(review, 403);
  assert.equal((await owner(review)).status, "succeeded");
  console.log(
    "Inbox → claim → start → messages → submit → owner review: succeeded",
  );
  await sql("DELETE FROM local_grant");
  await cli(inbox, 401);
  await sql("INSERT INTO local_grant VALUES(?,?,unixepoch()-1)", digest, sha);
  await cli(inbox, 401);
  await sql("UPDATE agents SET enabled=0");
  assert.equal((await owner({ type: "config.plan" })).status, "blocked");
  await owner(apply, 409);
  console.log("Revocation and expiry OK. Discarding local state.");
} finally {
  await mf.dispose();
}
