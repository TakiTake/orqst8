import { createRemoteJWKSet, jwtVerify } from "jose";
import { sha256 } from "../../packages/core/shared";

export interface Env {
  DB: D1Database;
  HOST: string;
  TEAM: string;
  AUD: string;
}
let keys: ReturnType<typeof createRemoteJWKSet> | undefined;
let issuer = "";
export async function authenticate(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  principal: "owner" | "service" = "owner",
) {
  if (!env.DB || !env.TEAM || !env.AUD) throw Error();
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (
    !jwt ||
    jwt.length > 8192 ||
    !/^[a-f0-9]{64}$/.test(env.AUD) ||
    // Some direct Preview invocations carry only the signed assertion.
    (ctx.access !== undefined && ctx.access?.aud !== env.AUD) ||
    !/^[a-z0-9-]{1,63}$/.test(env.TEAM) ||
    !env.TEAM
  )
    throw Error();
  const iss = "https://" + env.TEAM + ".cloudflareaccess.com";
  if (!keys || issuer !== iss) {
    keys = createRemoteJWKSet(new URL(iss + "/cdn-cgi/access/certs"), {
      timeoutDuration: 3000,
    });
    issuer = iss;
  }
  const { payload: p } = await jwtVerify(jwt, keys, {
    issuer: iss,
    audience: env.AUD,
    algorithms: ["RS256"],
    requiredClaims: ["exp", "iat"],
    maxTokenAge: 600,
  });
  const now = Math.floor(Date.now() / 1000);
  if (
    p.type !== "app" ||
    !(Array.isArray(p.aud)
      ? p.aud.length === 1 && p.aud[0] === env.AUD
      : principal === "service" && p.aud === env.AUD) ||
    typeof p.iat !== "number" ||
    typeof p.exp !== "number" ||
    !Number.isSafeInteger(p.iat) ||
    !Number.isSafeInteger(p.exp) ||
    p.iat > now ||
    p.exp <= p.iat
  )
    throw Error();
  return { p, iss, iat: p.iat, exp: p.exp };
}
export async function service(req: Request, env: Env, ctx: ExecutionContext) {
  const { p, iss, iat, exp } = await authenticate(req, env, ctx, "service");
  if (
    p.sub !== "" ||
    p.email !== undefined ||
    typeof p.common_name !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}\.access$/.test(p.common_name)
  )
    throw Error();
  return {
    hash: await sha256([iss, env.AUD, p.common_name].join("\n")),
    iat,
    exp,
  };
}
// HTTP/2 and proxies may omit Content-Length. Bound the actual stream.
export async function body(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw Error();
  const bytes = new Uint8Array(999);
  let n = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > bytes.length) {
      await reader.cancel();
      throw Error();
    }
    bytes.set(value, n);
    n += value.length;
  }
  return JSON.parse(
    new TextDecoder("utf8", { fatal: true }).decode(bytes.subarray(0, n)),
  );
}
