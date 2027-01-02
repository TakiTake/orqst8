// Run by the owner from the new worktree only. No remote command during prepare/build.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { cf, native } from "./native.mjs";

const revision = "b91ae9c5b299392557631cddf274651c5fcddeae";
const read = (p) => readFileSync(p, "utf8");
const save = (p, s) => writeFileSync(p, s, { flag: "wx", mode: 0o600 });
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();
const migrations = [
  "0001_core.sql",
  "0002_identity.sql",
  "0003_demo.sql",
  "0004_agent_window.sql",
  "0005_reissue.sql",
];
const dir = ".sandbox/window-migrations";
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
async function main(mode, code) {
  const source = resolve(process.env.HOME, "orq-agent-trial");
  assert.match(account, /^[a-f0-9]{32}$/);
  assert.equal(git("rev-parse", "HEAD"), code);
  assert.equal(git("status", "--porcelain"), "");
  assert.equal(git("-C", source, "rev-parse", "HEAD"), revision);
  git("merge-base", "--is-ancestor", revision, code);
  git(
    "diff",
    "--exit-code",
    revision,
    code,
    "--",
    "demo.snapshot.json",
    "manifests",
    "package-lock.json",
    "infra/migrations",
    "infra/sandbox/0004_agent_window.sql",
  );
  assert.equal(cf(["--version"]), "1.4.0");
  if (mode === "prepare") {
    // Reuse #18's exact validation of #17 backups, retry bindings and production exclusion.
    execFileSync(
      process.execPath,
      [
        "scripts/retry-preview.mjs",
        "check",
        resolve(source, "../orq-jwt-trial"),
        revision,
      ],
      { cwd: source, stdio: "pipe" },
    );
    mkdirSync(".sandbox", { mode: 0o700 });
    mkdirSync(dir);
    save(".sandbox/account", account);
    for (const role of ["owner", "agent"])
      save(
        ".sandbox/" + role + ".json",
        read(join(source, ".sandbox", role + ".json")),
      );
    for (const f of migrations) save(join(dir, f), read(path(f)));
  }
  function path(f) {
    return (
      (migrations.indexOf(f) < 3 ? "infra/migrations/" : "infra/sandbox/") + f
    );
  }
  assert.equal(read(".sandbox/account"), account);
  assert.deepEqual(readdirSync(dir).sort(), migrations);
  for (const f of migrations) assert.equal(read(join(dir, f)), read(path(f)));
  const configs = {};
  for (const role of ["owner", "agent"]) {
    const filename = ".sandbox/" + role + ".json";
    const text = read(filename);
    assert.equal(text, read(join(source, filename)));
    configs[role] = JSON.parse(text);
  }
  const p = configs.owner.previews;
  const desired = JSON.parse(JSON.parse(p.define.ORQ_DESIRED));
  assert.equal(desired.sha, revision);
  assert.equal(
    desired.contentHash,
    JSON.parse(read("demo.snapshot.json")).contentHash,
  );
  assert.deepEqual(p.d1_databases, configs.agent.previews.d1_databases);
  const db = p.d1_databases[0];
  assert.equal(db.database_name, "orqst8-sandbox-trial-2");
  const id = db.database_id;
  if (mode === "prepare") return console.log("COPY_OK");
  if (mode === "build") {
    for (const role of ["agent", "owner"]) {
      native(role, configs[role], revision);
      console.log(role, "PREVIEW_BUILD_OK");
    }
    return;
  }
  const d1 = (...args) => cf(["d1", ...args, "--profile", "orq-trial"]);
  const rows = (sql) => {
    assert.match(sql, /^SELECT /);
    const [out] = JSON.parse(d1("raw", id, "--sql", sql));
    assert.ok(out.success && out.meta.rows_written === 0);
    return out.results.rows;
  };
  if (mode === "pause") {
    d1(
      "raw",
      id,
      "--sql",
      "UPDATE runtime_config SET paused=1 WHERE singleton=1",
    );
    assert.deepEqual(rows("SELECT paused FROM runtime_config"), [[1]]);
    return console.log("PAUSED");
  }
  const applied = rows("SELECT name FROM d1_migrations ORDER BY name").flat();
  const upgraded = applied.length === 5;
  assert.deepEqual(applied, upgraded ? migrations : migrations.slice(0, 4));
  if (mode === "status") {
    const table = upgraded ? "trial_history" : "agent_window";
    const [state] = rows(
      `SELECT c.paused,w.revoked,w.expires<=unixepoch(),w.requests,t.status,t.version FROM runtime_config c JOIN ${table} w JOIN tasks t ON t.id=w.task ORDER BY w.${upgraded ? "id" : "singleton"} DESC LIMIT 1`,
    );
    assert.ok(
      ["queued", "leased", "running", "review", "succeeded"].includes(state[4]),
    );
    console.log("paused revoked expired requests status version", ...state);
    return;
  }
  const permissions = JSON.stringify(
    desired.documents[0].spec.roles.developer.allow,
  );
  const result =
    rows(`SELECT w.subject_hash,r.content_hash,c.revision,m.permissions
 FROM agent_window w JOIN runtime_config c ON c.revision=w.revision JOIN demo_registration r ON r.revision=c.revision
 JOIN tasks t ON t.id=w.task AND t.project_id=w.project AND t.assignee_id=w.agent
 JOIN members m ON m.project_id=w.project AND m.agent_id=w.agent
 JOIN agents a ON a.id=w.agent JOIN projects p ON p.id=w.project
 WHERE c.paused=1 AND (w.revoked=1 OR w.expires<=unixepoch()) AND w.requests=0
 AND w.project='demo-sandbox' AND w.agent='demo-cli' AND a.enabled=1 AND a.concurrency=1
 AND p.classification='public' AND p.concurrency=1 AND p.daily_limit=5
 AND t.status='queued' AND t.version=1 AND t.attempt=0 AND t.title='ORQ-DEMO-1' AND t.creator_id='owner'
 AND t.result IS NULL AND t.lease_id IS NULL AND NOT EXISTS(SELECT 1 FROM receipts WHERE actor_id='demo-cli')
 AND (SELECT count(*) FROM tasks)=1 AND NOT EXISTS(SELECT 1 FROM machine_grants)`);
  assert.deepEqual(result, [
    [p.vars.SERVICE_HASH, desired.contentHash, revision, permissions],
  ]);
  if (upgraded) {
    assert.deepEqual(rows("SELECT count(*) FROM trial_grants"), [[0]]);
    assert.deepEqual(rows("SELECT count(*) FROM trial_ready"), [[1]]);
  }
  if (mode === "check")
    return console.log(upgraded ? "MIGRATED_READY" : "LEGACY_READY");
  if (mode === "migrate") {
    assert.ok(!upgraded);
    assert.deepEqual(JSON.parse(d1("migrations", "list", id, "--dir", dir)), [
      { Name: migrations[4] },
    ]);
    const backup = JSON.parse(d1("time-travel", "get-bookmark", id));
    assert.ok(backup.bookmark);
    save(".sandbox/before-" + Date.now() + ".json", JSON.stringify(backup));
    d1("migrations", "apply", id, "--dir", dir);
    return console.log("MIGRATION_RETURNED_CHECK_AGAIN");
  }
  assert.ok(upgraded && mode === "deploy-trials");
  for (const role of ["agent", "owner"]) {
    const { args, cwd } = native(role, configs[role], revision);
    cf(args, cwd);
    console.log(role, "TRIAL_UPLOADED");
  }
}
main(...process.argv.slice(2)).catch(() => {
  console.error("STOP_CHECK_PIN_PROFILE_DATABASE_OR_STATE");
  process.exitCode = 1;
});
