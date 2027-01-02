// No credentials or API calls. Exercise the pinned cf Preview builder.
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { desired } from "../scripts/desired.mjs";
import { native } from "../scripts/sandbox-cf/native.mjs";
process.env.CLOUDFLARE_ACCOUNT_ID = "1".repeat(32);
const pin = "b91ae9c5b299392557631cddf274651c5fcddeae";
const db = { database_id: randomUUID() };
mkdirSync(".sandbox", { recursive: true, mode: 0o700 });
for (const role of ["owner", "agent"]) {
  const name = role === "owner" ? "orqst8-sandbox" : "orqst8-sandbox-agent";
  native(
    role,
    {
      name,
      previews: {
        vars: {
          HOST: "trial-" + name + ".test.workers.dev",
          TEAM: "test",
          AUD: "a".repeat(64),
          ...(role === "owner"
            ? { OWNER_HASH: "b".repeat(64), SERVICE_HASH: "c".repeat(64) }
            : {}),
        },
        d1_databases: [db],
        define: role === "owner" ? { ORQ_DESIRED: desired(pin) } : {},
      },
    },
    pin,
  );
}
