import type { Context } from "hono";
import type { Actor, Env } from "../../../packages/core/shared";
import { execute, CommandError } from "../../../packages/core/commands";

export async function command<E extends { Bindings: Env }>(
  c: Context<E>,
  actor: Actor | null,
) {
  if (!actor) return c.json({ ok: false, code: "unauthenticated" }, 401);
  if (c.req.header("Content-Type")?.split(";")[0] !== "application/json")
    return c.json({ ok: false, code: "invalid" }, 415);
  try {
    const reader = c.req.raw.body?.getReader();
    if (!reader) return c.json({ ok: false, code: "invalid" }, 400);
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 160 * 1024) {
        await reader.cancel();
        return c.json({ ok: false, code: "invalid" }, 413);
      }
      chunks.push(value);
    }
    const data = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    let input: unknown;
    try {
      input = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(data),
      );
    } catch {
      return c.json({ ok: false, code: "invalid" }, 400);
    }
    return c.json({ ok: true, value: await execute(c.env, actor, input) });
  } catch (e) {
    if (e instanceof CommandError) {
      const status = (
        {
          invalid: 400,
          forbidden: 403,
          conflict: 409,
          unsupported: 400,
          unavailable: 503,
        } as const
      )[e.code];
      return c.json({ ok: false, code: e.code, message: e.message }, status);
    }
    return c.json({ ok: false, code: "unavailable" }, 503);
  }
}
