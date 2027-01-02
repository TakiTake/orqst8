import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

const inputs = {
  WORKER_TAG: randomUUID().replaceAll("-", ""),
  BUILD_TOKEN_UUID: randomUUID(),
  ORQ_D1_ID: randomUUID(),
  GITHUB_OWNER_ID: "1",
  GITHUB_REPO_ID: "2",
};
function plan(overrides = {}) {
  return spawnSync(process.execPath, ["scripts/plan-builds.mjs"], {
    encoding: "utf8",
    env: { ...inputs, ...overrides },
  });
}

it.each(Object.keys(inputs))("rejects invalid %s without echoing it", (key) => {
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
    provider_account_name: "TakiTake",
    repo_name: "orqst8",
    branch: "main",
  });
  expect(body.previews_enabled).toBe(false);
  expect(body).not.toHaveProperty("previews_base_config");
  expect(body.production_settings.environment_variables.ORQ_D1_ID.value).toBe(
    inputs.ORQ_D1_ID,
  );
  expect(body.production_settings.build_command).toContain("npm ci --include=dev");
  expect(body.production_settings.build_command).toContain(
    "npm run build:cloudflare",
  );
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
      cwd: "tests",
      encoding: "utf8",
      env: { WORKERS_CI_BRANCH: branch },
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
  }
});

it("generates isolated production bindings and refuses stale or missing input", () => {
  const cwd = mkdtempSync(join(tmpdir(), "orqst8-"));
  const file = join(cwd, "wrangler.production.jsonc");
  const generate = (id: string) =>
    spawnSync(process.execPath, [resolve("scripts/production-config.mjs")], {
      cwd,
      env: { ORQ_D1_ID: id },
    });
  const id = randomUUID();
  expect(generate(id).status).toBe(0);
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
    name: "orqst8",
    main: "apps/api-worker/src/production.ts",
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: false, logs: { enabled: false, invocation_logs: false }, traces: { enabled: false } },
    vars: { ORQ_ENV: "production" },
    secrets: { required: ["OIDC_CONFIG"] },
    assets: { directory: "./dist-cloudflare", run_worker_first: true },
    d1_databases: [
      { binding: "DB", database_id: id, database_name: "orqst8-production" },
    ],
  });
  expect(generate(id.replace(/[a-f0-9]/g, "0")).status).toBe(1);
  expect(existsSync(file)).toBe(false);
  expect(generate("").status).toBe(1);
});

it("binds the desired snapshot to the main checkout and rejects stale build metadata", () => {
  const sha = spawnSync("git", ["rev-parse", "HEAD"], {encoding:"utf8"}).stdout.trim();
  const probe = (branch: string, commit: string) => spawnSync(process.execPath, [
    "--input-type=module", "-e",
    'import {buildDefine} from "./scripts/desired.mjs"; const {ORQ_DESIRED}=buildDefine(process.env); if(JSON.parse(JSON.parse(ORQ_DESIRED)).sha!==process.env.WORKERS_CI_COMMIT_SHA) process.exit(1)',
  ], {env:{PATH:process.env.PATH, WORKERS_CI:"1", WORKERS_CI_BRANCH:branch, WORKERS_CI_COMMIT_SHA:commit}});
  expect(probe("main",sha).status).toBe(0);
  expect(probe("other",sha).status).toBe(1);
  expect(probe("main","0".repeat(40)).status).toBe(1);
});
