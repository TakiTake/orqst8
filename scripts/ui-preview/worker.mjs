// No static assets binding: the internal asset router does not propagate ctx.access.
import files from "./files.mjs";
const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};
export default {
  async fetch(request, env, ctx) {
    const deny = () => new Response(null, { status: 403, headers });
    if (!env.UI_OWNER || !ctx.access?.aud) return deny();
    try {
      const email = (await ctx.access.getIdentity())?.email;
      if (!email) return deny();
      const match = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(ctx.access.aud + "\n" + email.toLowerCase()),
      );
      if (
        [...new Uint8Array(match)]
          .map((x) => x.toString(16).padStart(2, "0"))
          .join("") !== env.UI_OWNER
      )
        return deny();
    } catch {
      return deny();
    }
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" || !Object.hasOwn(files, path))
      return new Response(null, { status: 404, headers });
    const [type, body] = files[path];
    return new Response(body, {
      headers: { ...headers, "Content-Type": type + "; charset=utf-8" },
    });
  },
};
