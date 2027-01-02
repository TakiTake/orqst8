// Only reads existing #17 files. Never contacts Cloudflare or runs migrations.
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { repin } from "./repin-sandbox.mjs";
const base = "0a2e840be14474d2cac8aa4f390ad24a5272c082";
const name = "orqst8-sandbox-trial-2";
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const check = (ok) => {
  if (!ok) throw Error();
};
function read(path) {
  check(lstatSync(path).isFile());
  return readFileSync(path, "utf8");
}
export function retry(before, files, snapshot, pin, production) {
  check(/^[0-9a-f]{40}$/.test(pin) && pin !== base && uuid.test(production));
  // Rebuild the #17 credentials, hosts and snapshot from its original backup.
  const expected = repin(before, snapshot, base);
  const db = JSON.parse(files.database).d1_databases;
  check(
    db.length === 1 && db[0].binding === "DB" && db[0].database_name === name,
  );
  const id = db[0].database_id;
  check(typeof id === "string" && uuid.test(id) && id !== production);
  for (const k of ["owner", "agent"]) {
    const c = JSON.parse(expected[k]);
    const binding = c.previews.d1_databases[0];
    check(id !== binding.database_id);
    binding.database_name = name;
    binding.database_id = id;
    check(isDeepStrictEqual(JSON.parse(files[k]), c));
  }
  check(files.owner.split(base).length === 2);
  const owner = files.owner.replace(base, pin);
  const c = JSON.parse(files.owner);
  c.previews.define.ORQ_DESIRED = c.previews.define.ORQ_DESIRED.replace(
    base,
    pin,
  );
  check(isDeepStrictEqual(JSON.parse(owner), c));
  return { owner, agent: files.agent };
}
function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function run(mode, source, pin) {
  const here = process.cwd();
  check(
    source &&
      git(source, "rev-parse", "HEAD") === base &&
      git(here, "rev-parse", "HEAD") === pin,
  );
  for (const dir of [source, here]) {
    check(!git(dir, "status", "--porcelain", "--untracked-files=no"));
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
  const dir = join(source, ".sandbox");
  const before = {},
    files = {};
  for (const k of ["owner", "agent", "database"]) {
    before[k] = read(join(dir, "before", k + ".json"));
    files[k] = read(
      join(dir, "retry-" + (k === "database" ? "db" : k) + ".json"),
    );
  }
  const result = retry(
    before,
    files,
    JSON.parse(read("demo.snapshot.json")),
    pin,
    process.env.PRODUCTION_DB_COMPARE_ONLY,
  );
  if (mode === "prepare") {
    mkdirSync(".sandbox", { mode: 0o700 });
    for (const [k, data] of Object.entries(result))
      writeFileSync(".sandbox/" + k + ".json", data, {
        flag: "wx",
        mode: 0o600,
      });
  } else check(mode === "check");
  check(lstatSync(".sandbox").isDirectory());
  for (const [k, data] of Object.entries(result))
    check(read(".sandbox/" + k + ".json") === data);
  console.log("RETRY_PIN_OK", pin);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    run(...process.argv.slice(2));
  } catch {
    console.error("STOP_CHECK_RETRY_CONFIG_AND_PIN");
    process.exitCode = 1;
  }
}
