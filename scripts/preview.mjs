// Offline generation only. No production bindings, API calls or credentials.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { desired } from "./desired.mjs";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sha = process.env.REVIEW_SHA;
const hash = (v) => createHash("sha256").update(v).digest("hex");
function input(name, pattern) {
  const value = process.env[name];
  if (!value || !pattern.test(value)) throw Error("Check " + name);
  return value;
}
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tag = /^[a-f0-9]{64}$/;
const label = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
if (
  sha !== git("rev-parse", "HEAD") ||
  git("status", "--porcelain") ||
  git("branch", "--show-current") === "main" ||
  JSON.parse(readFileSync("node_modules/wrangler/package.json")).version !==
    "4.177.0"
)
  throw Error("Require clean reviewed non-main checkout and locked Wrangler");
const id = input("SANDBOX_DB", uuid);
const team = input("SANDBOX_TEAM", label);
const account = input("SANDBOX_LABEL", label);
const owner = input("OWNER_AUD", tag),
  agent = input("AGENT_AUD", tag);
if (id === input("PRODUCTION_DB_COMPARE_ONLY", uuid) || owner === agent)
  throw Error("Isolation required");
const pin = input("OWNER_EMAIL_HASH", tag);
const subject = hash(
  [
    "https://" + team + ".cloudflareaccess.com",
    agent,
    input("SERVICE_CLIENT_ID", /^[A-Za-z0-9_-]{1,128}\.access$/),
  ].join("\n"),
);
const define = { ORQ_DESIRED: desired(sha) };
const db = {
  binding: "DB",
  database_id: id,
  database_name: "orqst8-sandbox-trial",
};
const base = {
  compatibility_date: "2026-08-01",
  workers_dev: false,
  preview_urls: false,
  observability: {
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  },
};
mkdirSync(".sandbox", { mode: 0o700 });
mkdirSync(".sandbox/migrations");
for (const file of [
  "0001_core",
  "0002_identity",
  "0003_demo",
  "0004_agent_window",
  "0005_reissue",
]) {
  const dir = /^000[45]/.test(file) ? "sandbox" : "migrations";
  copyFileSync(
    "infra/" + dir + "/" + file + ".sql",
    ".sandbox/migrations/" + file + ".sql",
  );
}
function write(name, obj) {
  writeFileSync(
    ".sandbox/" + name + ".json",
    JSON.stringify(obj, null, 2) + "\n",
    { mode: 0o600, flag: "wx" },
  );
}
write("database", {
  ...base,
  name: "orqst8-sandbox-db",
  d1_databases: [{ ...db, migrations_dir: "migrations" }],
});
for (const role of ["owner", "agent"]) {
  const human = role === "owner";
  const name = "orqst8-sandbox" + (human ? "" : "-agent");
  const HOST = "trial-" + name + "." + account + ".workers.dev";
  write(role, {
    ...base,
    name,
    main: "../apps/sandbox/" + role + ".ts",
    previews: {
      observability: base.observability,
      d1_databases: [db],
      define: human ? define : {},
      vars: {
        HOST,
        TEAM: team,
        AUD: human ? owner : agent,
        ...(human ? { OWNER_HASH: pin, SERVICE_HASH: subject } : {}),
      },
    },
  });
}
