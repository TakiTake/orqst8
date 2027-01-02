// A disposable checkout exercises the production comparison guard without any provider.
import {
  mkdtempSync,
  copyFileSync,
  cpSync,
  readFileSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const cwd = mkdtempSync(join(tmpdir(), "preview-check-"));
for (const file of ["infra", "manifests", "demo.snapshot.json", ".gitignore"])
  cpSync(file, join(cwd, file), { recursive: true });
mkdirSync(join(cwd, "node_modules/wrangler"), { recursive: true });
copyFileSync(
  "node_modules/wrangler/package.json",
  join(cwd, "node_modules/wrangler/package.json"),
);
const git = (...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
git("init", "-b", "trial");
git("add", ".");
git(
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.invalid",
  "commit",
  "-m",
  "fixture",
);
const env = {
  PATH: process.env.PATH,
  REVIEW_SHA: git("rev-parse", "HEAD"),
  SANDBOX_LABEL: "test",
  SANDBOX_TEAM: "test",
  SANDBOX_DB: randomUUID(),
  PRODUCTION_DB_COMPARE_ONLY: randomUUID(),
  OWNER_AUD: "a".repeat(64),
  AGENT_AUD: "b".repeat(64),
  OWNER_EMAIL_HASH: "c".repeat(64),
  SERVICE_CLIENT_ID: "dummy.access",
};
const generate = (overrides) =>
  spawnSync(process.execPath, [join(process.cwd(), "scripts/preview.mjs")], {
    cwd,
    env: { ...env, ...overrides },
  });
for (const bad of [
  { SANDBOX_DB: env.PRODUCTION_DB_COMPARE_ONLY },
  { REVIEW_SHA: "0".repeat(40) },
  { AGENT_AUD: env.OWNER_AUD },
]) {
  assert.equal(generate(bad).status, 1);
  assert.equal(existsSync(join(cwd, ".sandbox")), false);
}
assert.equal(generate({}).status, 0);
const read = (name) =>
  JSON.parse(readFileSync(join(cwd, ".sandbox", name + ".json"), "utf8"));
const binding = read("database").d1_databases[0];
assert.equal(binding.database_id, env.SANDBOX_DB);
for (const role of ["owner", "agent"]) {
  const config = read(role);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.d1_databases, undefined);
  assert.equal(config.vars, undefined);
  assert.equal(
    config.previews.d1_databases[0].database_id,
    binding.database_id,
  );
  assert.ok(!JSON.stringify(config).includes(env.PRODUCTION_DB_COMPARE_ONLY));
}
assert.equal(
  JSON.parse(JSON.parse(read("owner").previews.define.ORQ_DESIRED)).sha,
  env.REVIEW_SHA,
);
assert.equal(generate({}).status, 1);
