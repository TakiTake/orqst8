// Temporary, unprivileged callback only. No token exchange, logs, sessions or storage.
import { CompactEncrypt, importJWK } from "jose";

const encoder = new TextEncoder();
export default {
  async fetch(request, env) {
    const headers = {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    };
    const deny = () =>
      new Response("Verification unavailable.", { status: 400, headers });
    try {
      const url = new URL(request.url);
      const query = url.searchParams;
      if (
        request.method !== "GET" ||
        url.origin !== env.ORIGIN ||
        url.pathname !== "/auth/callback" ||
        !(Number(env.EXPIRES) > Date.now() / 1000) ||
        request.url.length > 8192 ||
        query.getAll("state").length !== 1 ||
        query.getAll("code").length !== 1 ||
        !query.get("code") ||
        [...query.keys()].some((k) => !["code", "state", "iss"].includes(k))
      )
        return deny();
      const hash = await crypto.subtle.digest(
        "SHA-256",
        encoder.encode(query.get("state")),
      );
      if (
        [...new Uint8Array(hash)]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("") !== env.STATE_HASH
      )
        return deny();
      const key = await importJWK(JSON.parse(env.PUBLIC_KEY), "RSA-OAEP-256");
      const sealed = await new CompactEncrypt(encoder.encode(request.url))
        .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM" })
        .encrypt(key);
      // Clear the query from the visible history entry. The page has no external resources.
      const nonce = crypto.randomUUID();
      headers["Content-Type"] = "text/html; charset=utf-8";
      headers["Content-Security-Policy"] +=
        "; script-src 'nonce-" +
        nonce +
        "'; base-uri 'none'; form-action 'none'";
      return new Response(
        `<!doctype html><meta charset="utf-8"><script nonce="${nonce}">history.replaceState(null,"","/done")</script><pre>${sealed}</pre>`,
        { headers },
      );
    } catch {
      return deny();
    }
  },
};
