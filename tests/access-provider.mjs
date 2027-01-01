import { generateKeyPair, SignJWT, exportJWK } from "jose";
if (process.argv[1]?.endsWith("/verify-access-cli.mjs")) {
  if (process.env.CASE === "session-timeout") {
    const timer = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) =>
      timer(fn, ms === 300000 ? 1500 : ms, ...args);
  }
  if (process.env.CASE === "timeout") {
    const timer = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) =>
      timer(fn, ms === 900000 ? 200 : ms, ...args);
  }
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const issuer = process.env.ACCESS_ISSUER;
  globalThis.fetch = async (url, init) => {
    if (process.env.CASE === "network") throw Error("never-output");
    if (process.env.CASE === "status")
      return new Response("never-output", { status: 503 });
    if (url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/authorization",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/jwks",
        scopes_supported: ["openid"],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code_with_pkce"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods: ["client_secret_basic"],
      });
    if (process.env.CASE === "denied")
      return Response.json(
        { error: "invalid_client", error_description: "never-output" },
        { status: 401 },
      );
    if (url === issuer + "/jwks")
      return Response.json({
        keys: [
          { ...(await exportJWK(publicKey)), kid: "synthetic", alg: "RS256" },
        ],
      });
    if (url === issuer + "/token") {
      if (process.env.CASE === "session-network") throw Error("never-output");
      if (process.env.CASE === "denied")
        return Response.json(
          { error: "invalid_client", error_description: "never-output" },
          { status: 401 },
        );
      if (
        new Headers(init.headers).get("authorization") !==
        "Basic " + btoa("synthetic:testonly")
      )
        return new Response(null, { status: 400 });
      const nonce = new URLSearchParams(init.body).get("code").slice(4);
      const id_token = await new SignJWT({
        sub: "owner-success",
        nonce,
        iss: issuer,
        aud: "synthetic",
      })
        .setIssuedAt()
        .setExpirationTime("2m")
        .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
        .sign(privateKey);
      return Response.json({
        id_token,
        access_token: "test-token",
        token_type: "Bearer",
      });
    }
    throw Error();
  };
}
