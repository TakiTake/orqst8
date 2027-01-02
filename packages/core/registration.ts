import { sha256 } from "./shared";

declare const ORQ_DESIRED: string;
const project = "demo-sandbox";
const agent = "demo-cli";
const permissions = [
  "task:read",
  "task:claim",
  "task:complete",
  "artifact:write",
  "message:read",
  "message:send",
];

// Only the reviewed build supplies documents. Requests carry comparison values only.
async function projection() {
  if (typeof ORQ_DESIRED !== "string") throw Error();
  const { schemaVersion, sha, contentHash, documents } =
    JSON.parse(ORQ_DESIRED);
  if (
    schemaVersion !== 1 ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    documents.length !== 3 ||
    documents.some(
      (doc: { apiVersion: string }) =>
        doc.apiVersion !== "agents.example.io/v1alpha1",
    ) ||
    (await sha256(JSON.stringify(documents))) !== contentHash
  )
    throw Error();
  const [policy, worker, space] = documents;
  const a = worker.spec,
    p = space.spec,
    r = policy.spec;
  const binding = r.bindings[0];
  const allow = r.roles.developer.allow;
  if (
    worker.kind !== "Agent" ||
    worker.metadata.name !== agent ||
    a.provider !== "custom" ||
    a.enabled !== true ||
    a.integrationStatus !== "verified" ||
    a.identity.principal !== "agent:" + agent ||
    a.identity.authentication.type !== "api-token" ||
    a.identity.authentication.credentialRef !== "ephemeral-local-only" ||
    a.communication.adapter !== "rest" ||
    a.communication.mode !== "pull" ||
    a.communication.endpointRef ||
    a.limits.maxConcurrentTasks !== 1 ||
    a.limits.maxDelegationDepth !== 0 ||
    space.kind !== "Project" ||
    space.metadata.name !== project ||
    p.classification !== "public" ||
    p.members.length !== 1 ||
    p.members[0] !== agent ||
    p.limits.maxConcurrentTasks !== 1 ||
    p.limits.maxTasksPerDay !== 5 ||
    p.limits.maxDelegationDepth !== 0 ||
    policy.kind !== "AccessPolicy" ||
    policy.metadata.name !== project ||
    r.projectRef !== project ||
    r.bindings.length !== 1 ||
    binding.agent !== agent ||
    binding.role !== "developer" ||
    Object.keys(r.roles).length !== 1 ||
    JSON.stringify(allow) !== JSON.stringify(permissions)
  )
    throw Error();
  return {
    sha,
    contentHash,
    project,
    agent,
    displayName: p.displayName,
    permissions: allow,
    dailyLimit: p.limits.maxTasksPerDay,
    concurrency: a.limits.maxConcurrentTasks,
  };
}

// Only bootstrap -> generation 1. Never edit, replace, revive, or delete runtime rows.
const clean = `paused=1 AND revision='bootstrap'
 AND NOT EXISTS(SELECT 1 FROM agents)
 AND NOT EXISTS(SELECT 1 FROM projects)
 AND NOT EXISTS(SELECT 1 FROM members)
 AND NOT EXISTS(SELECT 1 FROM messages)
 AND NOT EXISTS(SELECT 1 FROM tasks)
 AND NOT EXISTS(SELECT 1 FROM machine_grants)
 AND NOT EXISTS(SELECT 1 FROM demo_registration)
 AND NOT EXISTS(SELECT 1 FROM audit)
 AND NOT EXISTS(SELECT 1 FROM receipts)`;

export async function registration(
  db: D1Database,
  input: Record<string, unknown>,
) {
  const d = await projection();
  const read = async () => {
    const row = await db
      .prepare(
        `SELECT revision,paused,(${clean}) AS ready,
      EXISTS(SELECT 1 FROM demo_registration r
        JOIN members m ON m.project_id=? AND m.agent_id=?
        JOIN agents a ON a.id=m.agent_id
        JOIN projects p ON p.id=m.project_id
        WHERE r.revision=runtime_config.revision AND r.content_hash=?
          AND m.permissions=? AND a.enabled=1 AND a.concurrency=?
          AND p.display_name=? AND p.classification='public' AND p.concurrency=? AND p.daily_limit=?
      ) AS matches FROM runtime_config WHERE singleton=1`,
      )
      .bind(
        project,
        agent,
        d.contentHash,
        JSON.stringify(d.permissions),
        d.concurrency,
        d.displayName,
        d.concurrency,
        d.dailyLimit,
      )
      .first<{
        revision: string;
        paused: number;
        ready: number;
        matches: number;
      }>();
    if (!row) throw Error();
    return {
      ...d,
      revision: row.revision,
      paused: row.paused,
      status: row.matches ? "registered" : row.ready ? "create" : "blocked",
    };
  };
  if (input.type === "config.plan") return read();
  if (
    input.expectedRevision !== "bootstrap" ||
    input.sha !== d.sha ||
    input.contentHash !== d.contentHash
  )
    return null;
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO demo_registration VALUES(
        COALESCE((SELECT singleton FROM runtime_config WHERE singleton=1 AND ${clean}),0),?,?,unixepoch())`,
        )
        .bind(d.sha, d.contentHash),
      db
        .prepare("INSERT INTO projects VALUES(?,?,'public',?,?)")
        .bind(project, d.displayName, d.concurrency, d.dailyLimit),
      db.prepare("INSERT INTO agents VALUES(?,1,?)").bind(agent, d.concurrency),
      db
        .prepare("INSERT INTO members VALUES(?,?,?)")
        .bind(project, agent, JSON.stringify(d.permissions)),
      db
        .prepare(
          "UPDATE runtime_config SET revision=? WHERE singleton=1 AND revision='bootstrap' AND paused=1",
        )
        .bind(d.sha),
      db
        .prepare(
          `INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
        VALUES(?,'owner','config.apply',?,1,unixepoch()*1000)`,
        )
        .bind(project, d.sha + ":" + d.contentHash),
    ]);
  } catch {
    const current = await read();
    if (current.status !== "registered" || current.revision !== d.sha)
      return null;
    return current;
  }
  return read();
}
