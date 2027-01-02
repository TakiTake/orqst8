// Offline, one-way copy from a clean #15 checkout. Never modify its files.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { validate } from "../apps/owner-probe/tool.mjs";
const base = "0f0ae1e9291b426d718f59205e2478ffbc4f2b3a";
function check(ok) {
  if (!ok) throw Error();
}
export function repin(files, snapshot, sha) {
  check(/^[0-9a-f]{40}$/.test(sha) && sha !== base);
  const c = JSON.parse(files.owner);
  const probe = validate(c, snapshot);
  const [db] = c.previews.d1_databases;
  const { HOST, TEAM, AUD } = c.previews.vars;
  check(typeof TEAM === "string" && typeof db.database_id === "string");
  const other = JSON.parse(files.agent);
  const aud = other.previews.vars.AUD;
  check(typeof aud === "string" && /^[a-f0-9]{64}$/.test(aud) && aud !== AUD);
  check(
    isDeepStrictEqual(other, {
      ...c,
      name: c.name + "-agent",
      main: "../apps/sandbox/agent.ts",
      previews: {
        ...c.previews,
        define: {},
        vars: {
          TEAM,
          AUD: aud,
          HOST: HOST.replace("sandbox.", "sandbox-agent."),
        },
      },
    }),
  );
  const { main, previews, ...common } = c;
  check(
    isDeepStrictEqual(JSON.parse(files.database), {
      ...common,
      name: "orqst8-sandbox-db",
      preview_urls: false,
      d1_databases: [{ ...db, migrations_dir: "migrations" }],
    }),
  );
  check(files.owner.split(base).length === 2);
  const owner = files.owner.replace(base, sha);
  c.previews.define.ORQ_DESIRED = c.previews.define.ORQ_DESIRED.replace(
    base,
    sha,
  );
  check(isDeepStrictEqual(JSON.parse(owner), c));
  return {
    owner,
    agent: files.agent,
    probe: { ...probe, main: "../apps/owner-probe/probe.ts" },
  };
}
function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function read(path) {
  check(lstatSync(path).isFile());
  return readFileSync(path, "utf8");
}
function save(path, data) {
  writeFileSync(path, data, { flag: "wx", mode: 0o600 });
}
function run(mode, source, pin) {
  const here = process.cwd();
  check(source && git(source, "rev-parse", "HEAD") === base);
  check(git(here, "rev-parse", "HEAD") === pin);
  for (const dir of [source, here]) {
    check(!git(dir, "status", "--porcelain"));
    check(
      JSON.parse(read(join(dir, "node_modules/wrangler/package.json")))
        .version === "4.177.0",
    );
  }
  git(here, "merge-base", "--is-ancestor", base, pin);
  git(
    here,
    "diff",
    "--exit-code",
    base,
    pin,
    "--",
    "demo.snapshot.json",
    "manifests",
    "infra",
    "package-lock.json",
  );
  const snapshot = JSON.parse(read("demo.snapshot.json"));
  const original = Object.fromEntries(
    ["owner", "agent", "database"].map((k) => [
      k,
      read(join(source, ".sandbox", k + ".json")),
    ]),
  );
  const result = repin(original, snapshot, pin);
  if (mode === "prepare") {
    mkdirSync(".sandbox", { mode: 0o700 });
    mkdirSync(".sandbox/before", { mode: 0o700 });
    for (const [k, data] of Object.entries(original))
      save(".sandbox/before/" + k + ".json", data);
    for (const k of ["owner", "agent"])
      save(".sandbox/" + k + ".json", result[k]);
  }
  check(lstatSync(".sandbox").isDirectory());
  for (const [k, data] of Object.entries(original))
    check(read(".sandbox/before/" + k + ".json") === data);
  for (const k of ["owner", "agent"])
    check(read(".sandbox/" + k + ".json") === result[k]);
  if (mode === "probe")
    save(".sandbox/probe.json", JSON.stringify(result.probe));
  else check(mode === "prepare" || mode === "check");
  console.log("PIN_OK", pin);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    run(...process.argv.slice(2));
  } catch {
    console.error("STOP_CHECK_SHA_CHECKOUT_OR_SANDBOX");
    process.exitCode = 1;
  }
}
