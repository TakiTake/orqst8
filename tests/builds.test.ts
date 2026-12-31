import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

const inputs = {
  WORKER_TAG: randomUUID().replaceAll("-", ""),
  BUILD_TOKEN_UUID: randomUUID(),
  GITHUB_OWNER_ID: "1",
  GITHUB_REPO_ID: "2",
};
function plan(overrides = {}) {
  return spawnSync(process.execPath, ["scripts/plan-builds.mjs"], {
    encoding: "utf8", env: { ...inputs, ...overrides },
  });
}

it.each(Object.keys(inputs))("rejects invalid %s without echoing it", key => {
  const result = plan({ [key]: "sensitive-value" });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr.trim()).toBe("Missing or invalid " + key);
});

it("plans only main candidate uploads and blocks missing config or other branches", () => {
  const result = plan();
  expect(result.status).toBe(0);
  const body = JSON.parse(result.stdout);
  expect(body.git_repository).toMatchObject({
    provider_account_name: "TakiTake", repo_name: "orqst8", branch: "main",
  });
  expect(body.previews_enabled).toBe(false);
  expect(body).not.toHaveProperty("previews_base_config");
  const command = body.production_settings.deploy_command;
  expect(command.split(" && ")).toEqual([
    'test "$WORKERS_CI_BRANCH" = main',
    "test -f wrangler.production.jsonc",
    "./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc",
  ]);
  // Exercise guards with a harmless stand-in even if production config exists later.
  const probe = command.replace("./node_modules/.bin/wrangler", "echo");
  for (const branch of ["main", "feature"]) {
    const run = spawnSync("sh", ["-c", probe], {
      cwd: "tests", encoding: "utf8", env: { WORKERS_CI_BRANCH: branch },
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
  }
});
