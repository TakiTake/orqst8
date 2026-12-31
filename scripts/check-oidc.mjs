import { readFileSync } from "node:fs";
import { parseSettings } from "../packages/core/oidc.ts";

try {
  parseSettings(readFileSync(0, "utf8"));
  console.log(
    "OIDC configuration shape valid. Verify provider metadata and owner separately.",
  );
} catch {
  console.error("Invalid OIDC configuration");
  process.exitCode = 1;
}
