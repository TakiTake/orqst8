import { it, expect } from "vitest";
import { Miniflare } from "miniflare";
import { build } from "esbuild";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { createHash } from "node:crypto";

it("returns only fixed stages for #15 owner checks, without DB or application handlers", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
  const aud = "a".repeat(64),
    iss = "https://sample.cloudflareaccess.com",
    email = "owner@example.invalid";
  const HOST = "trial-orqst8-sandbox.sample.workers.dev";
  const code = await build({
    stdin: {
      contents: `import app from "./apps/owner-probe/probe.ts";
 export default {fetch(req,env){const aud=req.headers.get("test-context");return app.fetch(req,env,aud?{access:{aud}}:{})}}`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: "esm",
  });
  const mf = new Miniflare({
    modules: true,
    script: code.outputFiles[0].text,
    compatibilityDate: "2026-08-01",
    bindings: {
      HOST,
      AUD: aud,
      TEAM: "sample",
      OWNER_HASH: createHash("sha256").update(email).digest("hex"),
      UNTIL: String(Date.now() + 900000),
    },
    outboundService: async (req: import("miniflare").Request) =>
      req.url === iss + "/cdn-cgi/access/certs"
        ? Response.json({ keys: [jwk] })
        : Response.error(),
  });
  async function probe(
    stage: string,
    claims: Record<string, unknown> = {},
    context = aud,
  ) {
    const now = Math.floor(Date.now() / 1000);
    const jwt = await new SignJWT({
      iss,
      aud: [aud],
      email,
      sub: "test",
      type: "app",
      iat: now,
      exp: now + 60,
      ...claims,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .sign(
        stage === "SIGNATURE"
          ? (await generateKeyPair("RS256")).privateKey
          : privateKey,
      );
    const r = await mf.dispatchFetch(
      "https://" + (stage === "HOST" ? "other.invalid" : HOST) + "/",
      {
        method: stage === "REQUEST" ? "POST" : "GET",
        headers: {
          "test-context": context,
          ...(stage === "NO_JWT" || stage === "NO_CONTEXT_OR_JWT"
            ? {}
            : { "Cf-Access-Jwt-Assertion": jwt }),
        },
      },
    );
    expect(r.status).toBe(
      stage === "VERIFIED" || stage === "VERIFIED_JWT_NO_CONTEXT" ? 200 : 403,
    );
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(await r.text()).toBe("OWNER_PROBE " + stage);
  }
  try {
    for (const code of ["VERIFIED", "NO_JWT", "SIGNATURE", "HOST", "REQUEST"])
      await probe(code);
    await probe("VERIFIED_JWT_NO_CONTEXT", {}, "");
    await probe("SIGNATURE", {}, "");
    await probe("EMAIL_PIN", { email: "different@example.invalid" }, "");
    await probe("AGE", { iat: 1 }, "");
    await probe("NO_CONTEXT_OR_JWT", {}, "");
    await probe("CONTEXT_AUD", {}, "wrong");
    await probe("ISSUER", { iss: "https://other.invalid" });
    await probe("JWT_AUD", { aud: ["other"] });
    await probe("AGE", { iat: 1 });
    await probe("EXPIRED", { exp: 1 });
    await probe("TIME", { iat: Math.floor(Date.now() / 1000) + 30 });
    await probe("IDENTITY", { sub: "" });
    await probe("EMAIL_PIN", { email: "different@example.invalid" });
  } finally {
    await mf.dispose();
  }
}, 30000);
