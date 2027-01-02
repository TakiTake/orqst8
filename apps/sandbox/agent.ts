import { service, body, type Env } from "./access";
import { sha256 } from "../../packages/core/shared";
const reply = (status: number, value?: unknown) =>
  Response.json(
    { ok: status === 200, value },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
const actions = ["inbox", "claim", "start", "message", "submit"];
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    try {
      const url = new URL(req.url);
      const op = url.pathname.slice(1);
      if (
        !/^trial-orqst8-sandbox-agent\.[a-z0-9-]{1,63}\.workers\.dev$/.test(
          env.HOST,
        ) ||
        url.origin !== "https://" + env.HOST ||
        url.search ||
        !actions.includes(op) ||
        req.method !== "POST" ||
        req.headers.has("authorization") ||
        req.headers.has("origin") ||
        req.headers.get("content-type") !== "application/json" ||
        req.headers.has("content-encoding")
      )
        return reply(403);
      const { hash, iat, exp } = await service(req, env, ctx);
      // Accept only an exact upstream echo of the already verified assertion.
      // Multiple cookies or combined Cookie headers cannot equal this string.
      const cookie = req.headers.get("Cookie");
      if (
        cookie !== null &&
        cookie !==
          "CF_Authorization=" + req.headers.get("Cf-Access-Jwt-Assertion")
      )
        return reply(403);
      const x = (await body(req)) as Record<string, unknown>;
      const leased = op === "start" || op === "submit" || op === "message";
      const fields =
        op === "inbox" ? [] : leased ? ["task", "lease"] : ["task"];
      if (
        !x ||
        typeof x !== "object" ||
        Array.isArray(x) ||
        Object.keys(x).length !== fields.length ||
        fields.some(
          (k) =>
            typeof x[k] !== "string" || !/^[a-f0-9-]{36}$/.test(x[k] as string),
        )
      )
        return reply(400);
      const db = env.DB;
      // The first statement aborts the entire transaction on denial or quota exhaustion.
      // No client can change task, principal, payload or the expected version for an operation.
      const task = op === "inbox" ? "" : String(x.task);
      const gate = db
        .prepare(
          `UPDATE trial_grants SET requests=CASE WHEN EXISTS(
 SELECT 1 FROM trial_active WHERE subject_hash=? AND issued<? AND unixepoch()<? AND (?='' OR task=?)
 ) THEN requests+1 ELSE -1 END WHERE id=(SELECT max(id) FROM trial_grants) RETURNING requests`,
        )
        .bind(hash, iat, exp, task, task);
      const key = "window-" + op + "-" + task;
      const digest = await sha256(JSON.stringify([op, task, x.lease ?? null]));
      const batch = [gate];
      if (op === "inbox") {
        batch.push(
          db.prepare(
            `SELECT t.id,t.version,t.status FROM tasks t JOIN trial_active w ON w.task=t.id`,
          ),
        );
      } else {
        const action = op === "message" ? "message.send" : "task." + op;
        const prior =
          "EXISTS(SELECT 1 FROM trial_active WHERE task=? AND unixepoch()<?) AND NOT EXISTS(SELECT 1 FROM receipts WHERE actor_id='demo-cli' AND action=? AND idem_key=?)";
        const now = "unixepoch()*1000";
        if (op === "message") {
          batch.push(
            db
              .prepare(
                `INSERT INTO messages SELECT ?,'demo-sandbox','demo-cli','owner','ORQ-DEMO-1 started',${now},?,?
 FROM tasks WHERE id=? AND status='running' AND version=3 AND lease_id=? AND lease_until>${now} AND ${prior}`,
              )
              .bind(
                crypto.randomUUID(),
                key,
                digest,
                task,
                String(x.lease),
                task,
                exp,
                action,
                key,
              ),
          );
        } else {
          const claim = op === "claim";
          const set = claim
            ? `status='leased',attempt=1,lease_started=${now},lease_until=MIN(${now}+600000,(SELECT expires*1000 FROM trial_active)),lease_id=?`
            : op === "start"
              ? "status='running'"
              : "status='review',result='ORQ-DEMO-1 OK',lease_id=NULL,lease_until=NULL,lease_started=NULL";
          const condition = claim
            ? `status='queued' AND version=1 AND attempt=0 AND NOT EXISTS(
 SELECT 1 FROM tasks WHERE (assignee_id='demo-cli' OR project_id='demo-sandbox') AND status IN ('leased','running') AND lease_until>${now})`
            : `status='${op === "start" ? "leased" : "running"}' AND version=${op === "start" ? 2 : 3} AND lease_until>${now} AND lease_id=?`;
          batch.push(
            db
              .prepare(
                `UPDATE tasks SET ${set},actor_id='demo-cli',action=?,idem_key=?,request_digest=?,updated_at=${now},version=version+1 WHERE id=? AND ${condition} AND ${prior}`,
              )
              .bind(
                ...(claim ? [crypto.randomUUID()] : []),
                action,
                key,
                digest,
                task,
                ...(claim ? [] : [String(x.lease)]),
                task,
                exp,
                action,
                key,
              ),
          );
        }
        batch.push(
          db
            .prepare(
              "SELECT response FROM receipts WHERE actor_id='demo-cli' AND action=? AND idem_key=? AND request_digest=?",
            )
            .bind(action, key, digest),
        );
      }
      const result = await db.batch<Record<string, unknown>>(batch);
      if (!result[0].results.length) return reply(403);
      const row = result.at(-1)!.results[0];
      if (!row) return reply(409);
      if (op === "inbox") return reply(200, row);
      const receipt = JSON.parse(String(row.response));
      return reply(200, {
        status: receipt.status,
        lease: op === "claim" ? receipt.leaseId : undefined,
      });
    } catch {
      return reply(403);
    }
  },
} satisfies ExportedHandler<Env>;
