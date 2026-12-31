import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const file = ".dev.vars";
if (!existsSync(file)) {
  const tokens = Object.fromEntries(["owner", "local-mock", "local-reviewer", "local-isolated"].map(id => [id, randomBytes(32).toString("base64url")]));
  writeFileSync(file, "DEV_TOKENS=" + JSON.stringify(tokens) + "\n", { mode: 0o600, flag: "wx" });
}
console.log("Local credentials are in .dev.vars; never commit or upload that file.");
