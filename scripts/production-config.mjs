import { buildDefine } from "./desired.mjs";
import { writeFileSync, rmSync } from "node:fs";

const file = "wrangler.production.jsonc";
rmSync(file, { force: true });
const id = process.env.ORQ_D1_ID;
if (
  !id ||
  !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id) ||
  /^[0-]+$/.test(id)
) {
  throw Error("Set ORQ_D1_ID to the verified orqst8-production database UUID");
}
writeFileSync(
  file,
  JSON.stringify(
    {
      name: "orqst8",
      define: buildDefine(process.env),
      main: "apps/api-worker/src/production.ts",
      compatibility_date: "2026-08-01",
      workers_dev: false,
      preview_urls: false,
      observability: { enabled: false, logs: { enabled: false, invocation_logs: false }, traces: { enabled: false } },
      vars: { ORQ_ENV: "production" },
      secrets: { required: ["OIDC_CONFIG"] },
      assets: {
        directory: "./dist-cloudflare",
        binding: "ASSETS",
        run_worker_first: true,
        not_found_handling: "single-page-application",
      },
      d1_databases: [
        {
          binding: "DB",
          database_name: "orqst8-production",
          database_id: id,
          migrations_dir: "infra/migrations",
        },
      ],
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
