// Run from the original #15 root with these files extracted into .sandbox/probe/.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";

const base = "0f0ae1e9291b426d718f59205e2478ffbc4f2b3a";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const check = (value) => {
  if (!value) throw Error();
};
const name = "orqst8-sandbox";
const opts = {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  timeout: 15000,
};
export function validate(c, snapshot) {
  const { HOST, TEAM, AUD, OWNER_HASH, SERVICE_HASH } = c.previews.vars;
  const [db] = c.previews.d1_databases;
  check(
    /^trial-orqst8-sandbox\.[a-z0-9-]{1,63}\.workers\.dev$/.test(HOST) &&
      /^[a-z0-9-]{1,63}$/.test(TEAM) &&
      TEAM,
  );
  check(
    [AUD, OWNER_HASH, SERVICE_HASH].every(
      (x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x),
    ),
  );
  check(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(db.database_id));
  const { sources, ...bundle } = snapshot;
  const observability = {
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  };
  const common = {
    name,
    compatibility_date: "2026-08-01",
    workers_dev: false,
    preview_urls: true,
    observability,
  };
  check(
    isDeepStrictEqual(c, {
      ...common,
      main: "../apps/sandbox/owner.ts",
      previews: {
        observability,
        d1_databases: [
          {
            binding: "DB",
            database_name: "orqst8-sandbox-trial",
            database_id: db.database_id,
          },
        ],
        define: {
          ORQ_DESIRED: JSON.stringify(JSON.stringify({ ...bundle, sha: base })),
        },
        vars: { HOST, TEAM, AUD, OWNER_HASH, SERVICE_HASH },
      },
    }),
  );
  return {
    ...common,
    main: "probe.ts",
    previews: {
      observability,
      vars: { HOST, TEAM, AUD, OWNER_HASH, UNTIL: String(Date.now() + 900000) },
    },
  };
}
export async function inspect(run = execFileSync, get = fetch) {
  const id = process.env.CLOUDFLARE_ACCOUNT_ID;
  check(/^[a-f0-9]{32}$/.test(id));
  const auth = JSON.parse(
    run("./node_modules/.bin/wrangler", ["auth", "token", "--json"], {
      ...opts,
      env: {
        ...process.env,
        WRANGLER_WRITE_LOGS: "false",
        WRANGLER_SEND_METRICS: "false",
      },
    }),
  );
  check(auth.type === "oauth" && typeof auth.token === "string" && auth.token);
  const r = await get(
    "https://api.cloudflare.com/client/v4/accounts/" +
      id +
      "/workers/scripts/" +
      name +
      "/subdomain",
    {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: "Bearer " + auth.token },
    },
  );
  check(r.ok);
  const { success, result } = await r.json();
  check(success === true);
  return result.enabled === false && result.previews_enabled === true
    ? "PARENT_OFF_PREVIEWS_ON"
    : "CHECK_DOMAINS";
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    check(execFileSync("git", ["rev-parse", "HEAD"], opts).trim() === base);
    check(!execFileSync("git", ["status", "--porcelain"], opts).trim());
    check(read("node_modules/wrangler/package.json").version === "4.177.0");
    const output = validate(
      read(".sandbox/owner.json"),
      read("demo.snapshot.json"),
    );
    switch (process.argv[2]) {
      case "check":
        console.log("PIN_OK");
        break;
      case "inspect":
        console.log(await inspect());
        break;
      case "prepare":
        writeFileSync(
          new URL("probe.json", import.meta.url),
          JSON.stringify(output),
          { mode: 0o600, flag: "wx" },
        );
        console.log("PROBE_READY");
        break;
      default:
        throw Error();
    }
  } catch {
    console.error("STOP_CHECK_PIN_CONFIG_OR_ACCESS");
    process.exitCode = 1;
  }
}
