import { buildSync } from "esbuild";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

export function cf(args, cwd = process.cwd(), env = {}) {
  return execFileSync(
    resolve("scripts/sandbox-cf/node_modules/.bin/cf"),
    args,
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
        CLOUDFLARE_TELEMETRY_DISABLED: "1",
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_WRITE_LOGS: "false",
        ...env,
      },
    },
  ).trim();
}
export function native(role, config, pin) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  assert.match(accountId, /^[a-f0-9]{32}$/);
  assert.equal(cf(["--version"]), "1.4.0");
  const cwd = mkdtempSync(resolve(".sandbox/build-"));
  const write = (path, data) =>
    writeFileSync(join(cwd, path), data, { flag: "wx", mode: 0o600 });
  const read = (path) =>
    JSON.parse(readFileSync(join(cwd, ".cloudflare/output/v1", path)));
  const { name, previews: p } = config;
  assert.equal(
    name,
    role === "owner" ? "orqst8-sandbox" : "orqst8-sandbox-agent",
  );
  const id = p.d1_databases[0].database_id;
  mkdirSync(join(cwd, "node_modules"));
  symlinkSync(
    resolve("node_modules/wrangler"),
    join(cwd, "node_modules/wrangler"),
  );
  symlinkSync(
    resolve("scripts/sandbox-cf/node_modules/cf"),
    join(cwd, "node_modules/cf"),
  );
  write(
    "package.json",
    JSON.stringify({
      private: true,
      type: "module",
      devDependencies: { cf: "1.4.0", wrangler: "4.177.0" },
    }),
  );
  // Resolve #18's compile-time ORQ_DESIRED before the native Preview build.
  const source = buildSync({
    entryPoints: ["apps/sandbox/" + role + ".ts"],
    define: p.define,
    format: "esm",
    platform: "browser",
    bundle: true,
    write: false,
  }).outputFiles[0].text;
  write("worker.mjs", source);
  const worker = {
    name,
    compatibilityDate: "2026-08-01",
    workersDev: false,
    previewUrls: true,
    observability: {
      enabled: false,
      logs: { enabled: false, invocationLogs: false },
      traces: { enabled: false },
    },
  };
  write(
    "cloudflare.config.ts",
    `import {defineConfig,bindings} from "cf/config";
 export default defineConfig(({isPreview})=>{
 if(!isPreview)throw Error("Preview only");
 return {accountId:${JSON.stringify(accountId)},worker:{...${JSON.stringify(worker)},entrypoint:"./worker.mjs",env:{
 DB:bindings.d1({id:${JSON.stringify(id)}}),...Object.fromEntries(Object.entries(${JSON.stringify(p.vars)}).map(([k,v])=>[k,bindings.text(v)]))
 }}};
 });`,
  );
  cf(["build"], cwd, { CLOUDFLARE_PREVIEW_BUILD: "true" });
  assert.deepEqual(read("config.json"), {
    producer: { name: "wrangler", version: "4.177.0" },
    settings: { accountId },
    buildContext: { isPreview: true },
  });
  const env = {
    DB: { type: "d1", id },
    ...Object.fromEntries(
      Object.entries(p.vars).map(([k, value]) => [k, { type: "text", value }]),
    ),
  };
  assert.deepEqual(read("workers/default/worker.config.json"), {
    ...worker,
    env,
    manifest: {
      type: "complete",
      mainModule: "worker.js",
      modules: { "worker.js": { type: "esm" } },
    },
  });
  const bundle = readFileSync(
    join(cwd, ".cloudflare/output/v1/workers/default/bundle/worker.js"),
    "utf8",
  );
  if (role === "owner") assert.ok(bundle.includes(pin));
  const args = [
    "previews",
    "deploy",
    "--prebuilt",
    "--preview-name",
    "trial",
    "--worker",
    name,
    "--profile",
    "orq-trial",
  ];
  const dry = JSON.parse(cf([...args, "--dry-run"], cwd));
  assert.ok(dry.dryRun === true && dry.executed === false);
  return { cwd, args };
}
