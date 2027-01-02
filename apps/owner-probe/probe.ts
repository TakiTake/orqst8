// Standalone diagnostic for #15. No router, application actions, assets or database.
import { createRemoteJWKSet, errors, jwtVerify } from "jose";
interface Pins {
  HOST: string;
  TEAM: string;
  AUD: string;
  OWNER_HASH: string;
  UNTIL: string;
}
function reply(code: string) {
  return new Response("OWNER_PROBE " + code, {
    status:
      code === "VERIFIED" || code === "VERIFIED_JWT_NO_CONTEXT" ? 200 : 403,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}
let cached:
  { iss: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;
function failure(e: unknown) {
  if (e instanceof errors.JWTExpired)
    return e.claim === "iat" ? "AGE" : "EXPIRED";
  if (e instanceof errors.JWTClaimValidationFailed) {
    switch (e.claim) {
      case "iss":
        return "ISSUER";
      case "aud":
        return "JWT_AUD";
      case "iat":
      case "exp":
      case "nbf":
        return "TIME";
      default:
        return "CLAIMS";
    }
  }
  if (
    e instanceof errors.JWSSignatureVerificationFailed ||
    e instanceof errors.JOSEAlgNotAllowed
  )
    return "SIGNATURE";
  if (e instanceof errors.JWTInvalid || e instanceof errors.JWSInvalid)
    return "FORMAT";
  return "KEYS_OR_VERIFY";
}
export default {
  async fetch(req: Request, env: Pins, ctx: ExecutionContext) {
    try {
      const url = new URL(req.url);
      if (
        req.method !== "GET" ||
        url.pathname !== "/" ||
        url.search ||
        req.headers.has("Authorization")
      )
        return reply("REQUEST");
      if (
        !env.TEAM ||
        !/^[a-z0-9-]{1,63}$/.test(env.TEAM) ||
        !/^trial-orqst8-sandbox\.[a-z0-9-]{1,63}\.workers\.dev$/.test(
          env.HOST,
        ) ||
        !(
          /^[a-f0-9]{64}$/.test(env.AUD) &&
          /^[a-f0-9]{64}$/.test(env.OWNER_HASH)
        )
      )
        return reply("CONFIG");
      if (url.origin !== "https://" + env.HOST) return reply("HOST");
      const remaining = Number(env.UNTIL) - Date.now();
      if (!(remaining > 0 && remaining <= 900000)) return reply("CLOSED");
      const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
      if (ctx.access === undefined && !jwt) return reply("NO_CONTEXT_OR_JWT");
      if (ctx.access !== undefined && ctx.access?.aud !== env.AUD)
        return reply("CONTEXT_AUD");
      if (!jwt) return reply("NO_JWT");
      if (jwt.length > 8192) return reply("FORMAT");
      const iss = "https://" + env.TEAM + ".cloudflareaccess.com";
      if (cached?.iss !== iss)
        cached = {
          iss,
          keys: createRemoteJWKSet(new URL(iss + "/cdn-cgi/access/certs"), {
            timeoutDuration: 3000,
          }),
        };
      const { payload: p } = await jwtVerify(jwt, cached.keys, {
        issuer: iss,
        audience: env.AUD,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat"],
        maxTokenAge: 600,
      });
      if (!Array.isArray(p.aud) || p.aud.length !== 1) return reply("JWT_AUD");
      if (
        typeof p.iat !== "number" ||
        typeof p.exp !== "number" ||
        !Number.isSafeInteger(p.iat) ||
        !Number.isSafeInteger(p.exp) ||
        p.iat > Math.floor(Date.now() / 1000) ||
        p.exp <= p.iat
      )
        return reply("TIME");
      if (
        p.type !== "app" ||
        typeof p.email !== "string" ||
        !p.email ||
        typeof p.sub !== "string" ||
        !p.sub ||
        p.common_name !== undefined
      )
        return reply("IDENTITY");
      const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(p.email),
      );
      const hex = Array.from(new Uint8Array(hash), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      if (hex !== env.OWNER_HASH) return reply("EMAIL_PIN");
      return reply(
        ctx.access === undefined ? "VERIFIED_JWT_NO_CONTEXT" : "VERIFIED",
      );
    } catch (e) {
      return reply(failure(e));
    }
  },
} satisfies ExportedHandler<Pins>;
