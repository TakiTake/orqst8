import { authenticate, body, type Env } from "./access";
import { sha256 } from "../../packages/core/shared";
import { execute } from "../../packages/core/commands";
import { page } from "./page";
interface Owner extends Env {
  OWNER_HASH: string;
  SERVICE_HASH: string;
}
const deny = () =>
  new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
export default {
  async fetch(req: Request, env: Owner, ctx: ExecutionContext) {
    try {
      const url = new URL(req.url);
      if (
        !/^trial-orqst8-sandbox\.[a-z0-9-]{1,63}\.workers\.dev$/.test(
          env.HOST,
        ) ||
        url.origin !== "https://" + env.HOST ||
        url.pathname !== "/" ||
        url.search ||
        req.headers.has("Authorization")
      )
        return deny();
      const { p } = await authenticate(req, env, ctx);
      if (
        typeof p.email !== "string" ||
        !p.email ||
        typeof p.sub !== "string" ||
        !p.sub ||
        p.common_name !== undefined ||
        (await sha256(p.email)) !== env.OWNER_HASH
      )
        return deny();
      if (req.method === "GET") return page();
      if (
        req.method !== "POST" ||
        req.headers.get("origin") !== url.origin ||
        req.headers.get("content-type") !== "application/json" ||
        req.headers.has("content-encoding")
      )
        return deny();
      const x = (await body(req)) as Record<string, string>;
      const db = env.DB;
      // Only this isolated migration creates the window table.
      const window = await db
        .prepare(
          "SELECT task,revoked,expires,requests,expires<=unixepoch() AS expired FROM agent_window",
        )
        .first();
      const run = (type: string, args = {}) =>
        execute(
          env as Owner & { ASSETS: Fetcher },
          { kind: "human", id: "owner" },
          { type, ...args },
        );
      const projectId = "demo-sandbox";
      const taskId = x.task;
      const write = { projectId, idempotencyKey: "one-demo" };
      const send = (value: unknown) =>
        Response.json({ value }, { headers: { "Cache-Control": "no-store" } });
      if (x.op === "pause")
        return send(await run("config.pause", { paused: true }));
      const plan = (await run("config.plan")) as {
        status: string;
        revision: string;
        sha: string;
        paused: number;
      };
      if (x.op === "inspect")
        return send({
          plan,
          window,
          tasks:
            plan.status === "registered"
              ? await run("inbox.list", { projectId })
              : [],
          messages:
            plan.status === "registered"
              ? await run("messages.list", { projectId })
              : [],
        });
      if (x.op === "apply")
        return send(
          await run("config.apply", {
            sha: x.sha,
            contentHash: x.contentHash,
            expectedRevision: "bootstrap",
          }),
        );
      if (plan.status !== "registered" || plan.revision !== plan.sha)
        return deny();
      switch (x.op) {
        case "resume":
          if (window?.revoked || window?.expired) return deny();
          return send(await run("config.pause", { paused: false }));
        case "create":
          return send(
            await run("task.create", {
              ...write,
              title: "ORQ-DEMO-1",
              assigneeId: "demo-cli",
            }),
          );
        case "issue":
          if (!/^[a-f0-9]{64}$/.test(env.SERVICE_HASH)) return deny();
          await db
            .prepare(
              `INSERT INTO agent_window(singleton,subject_hash,revision,project,agent,task,issued,expires)
 VALUES(1,?,?,'demo-sandbox','demo-cli',?,unixepoch(),unixepoch()+600)`,
            )
            .bind(env.SERVICE_HASH, plan.sha, taskId)
            .run();
          return send(true);
        case "approve":
          return send(
            await run("review.submit", {
              ...write,
              taskId,
              expectedVersion: 4,
              verdict: "approve",
            }),
          );
        default:
          return deny();
      }
    } catch {
      return deny();
    }
  },
} satisfies ExportedHandler<Owner>;
