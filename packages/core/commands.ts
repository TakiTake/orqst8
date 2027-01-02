import { registration } from "./registration";
import type { Actor, Env } from "./shared";
import { sha256 } from "./shared";
type Input = Record<string, unknown>;
type Scalar = string | number | null;
type Row = Record<string, any>;
export class CommandError extends Error {
  constructor(public code: "invalid"|"forbidden"|"conflict"|"unsupported"|"unavailable", message: string) { super(message); }
}
const bad = (message: string): never => { throw new CommandError("invalid",message); };
const deny = (): never => { throw new CommandError("forbidden","Operation not authorized"); };
const conflict = (): never => { throw new CommandError("conflict","State, lease, limit or idempotency conflict"); };
const fields: Record<string,string[]> = {
  "whoami": [], "projects.list": [], "inbox.list": ["projectId"],
  "messages.list": ["projectId"], "audit.list": ["projectId"], "config.get": [],
  "config.plan": [], "config.apply": ["expectedRevision","sha","contentHash"],
  "config.pause": ["paused"],
  "task.create": ["projectId","idempotencyKey","title","assigneeId"],
  "task.claim": ["projectId","idempotencyKey","taskId","expectedVersion"],
  "task.start": ["projectId","idempotencyKey","taskId","expectedVersion","leaseId"],
  "task.heartbeat": ["projectId","idempotencyKey","taskId","expectedVersion","leaseId"],
  "task.submit": ["projectId","idempotencyKey","taskId","expectedVersion","leaseId","result"],
  "task.fail": ["projectId","idempotencyKey","taskId","expectedVersion","leaseId","retryable"],
  "task.cancel": ["projectId","idempotencyKey","taskId","expectedVersion"],
  "review.submit": ["projectId","idempotencyKey","taskId","expectedVersion","verdict"],
  "message.send": ["projectId","idempotencyKey","to","body"]
};
const permissions: Record<string,string> = {
  "inbox.list":"task:read","messages.list":"message:read","task.create":"task:create",
  "task.claim":"task:claim","task.start":"task:claim","task.heartbeat":"task:claim",
  "task.submit":"task:complete","task.fail":"task:complete","task.cancel":"task:cancel",
  "review.submit":"review:submit","message.send":"message:send"
};
const idPattern = /^[a-zA-Z0-9-]{1,80}$/;
function str(input: Input, field: string, max = 80, pattern?: RegExp): string {
  const val = input[field];
  if (typeof val !== "string" || val.trim().length === 0 || new TextEncoder().encode(val).length > max || (pattern && !pattern.test(val))) return bad("Invalid "+field);
  return val;
}
function bool(input: Input, field: string): boolean {
  if (typeof input[field] !== "boolean") return bad("Invalid "+field);
  return input[field] as boolean;
}
function int(input: Input, field: string): number {
  const val = input[field];
  if (typeof val!=="number" || !Number.isSafeInteger(val) || val<1) return bad("Invalid "+field);
  return val;
}
const uuid = () => crypto.randomUUID();
export async function execute(env: Env, actor: Actor, input: unknown): Promise<unknown> {
  if (!input || typeof input!=="object" || Array.isArray(input)) return bad("Expected command object");
  const x = input as Input, type = str(x,"type");
  const required = Object.hasOwn(fields,type) ? fields[type] : undefined;
  if (!required) throw new CommandError("unsupported","Unknown command");
  if (Object.keys(x).some(k=>k!=="type"&&!required.includes(k))||required.some(k=>!Object.hasOwn(x,k))) return bad("Unexpected or missing fields");
  const db = env.DB;
  const stmt = (sql: string, ...params: Scalar[]) => db.prepare(sql).bind(...params);
  const first = (sql: string, ...params: Scalar[]) => stmt(sql,...params).first<Row>();
  const rows = async (sql: string, ...params: Scalar[]) => (await stmt(sql,...params).all<Row>()).results;
  if (type==="config.plan" || type==="config.apply") {
    if (actor.kind!=="human" || actor.id!=="owner") return deny();
    return await registration(db,x) ?? conflict();
  }
  if (type === "whoami") return actor;
  if (type === "projects.list") return actor.kind==="human" ? rows("SELECT * FROM projects ORDER BY id LIMIT 20") :
    rows("SELECT p.* FROM projects p JOIN members m ON m.project_id=p.id WHERE m.agent_id=? AND p.classification='public' ORDER BY p.id LIMIT 20",actor.id);
  if (type === "config.get" || type === "config.pause") {
    if (actor.kind!=="human") return deny();
    if (type==="config.pause") await stmt("UPDATE runtime_config SET paused=? WHERE singleton=1",bool(x,"paused")?1:0).run();
    return first("SELECT revision,paused FROM runtime_config WHERE singleton=1");
  }
  const project = str(x,"projectId",80,idPattern);
  const p = await first("SELECT * FROM projects WHERE id=?",project);
  if (!p) return deny();
  if (actor.kind==="agent") {
    if (p.classification!=="public") return deny();
    const m = await first("SELECT m.permissions FROM members m JOIN agents a ON a.id=m.agent_id WHERE m.project_id=? AND m.agent_id=? AND a.enabled=1",project,actor.id);
    const permission=permissions[type];
    if (!m||!permission||!JSON.parse(m.permissions).includes(permission)) return deny();
    if (type==="task.submit"&&!JSON.parse(m.permissions).includes("artifact:write")) return deny();
  }
  if (type==="inbox.list") {
    const select = "SELECT id,project_id,assignee_id,title,status,version,attempt,lease_until,result,created_at,updated_at FROM tasks WHERE project_id=?";
    return actor.kind==="human" ? rows(select+" ORDER BY created_at DESC LIMIT 20",project) :
      rows(select+" AND (assignee_id=? OR (status='review' AND EXISTS (SELECT 1 FROM members m,json_each(m.permissions) j WHERE m.project_id=? AND m.agent_id=? AND j.value='review:submit'))) ORDER BY created_at DESC LIMIT 20",project,actor.id,project,actor.id);
  }
  if (type==="messages.list") {
    const sql="SELECT id,sender_id,recipient_id,body,created_at FROM messages WHERE project_id=?";
    return actor.kind==="human" ? rows(sql+" ORDER BY created_at DESC LIMIT 20",project):
      rows(sql+" AND (sender_id=? OR recipient_id=?) ORDER BY created_at DESC LIMIT 20",project,actor.id,actor.id);
  }
  if (type==="audit.list") { if(actor.kind!=="human") return deny(); return rows("SELECT * FROM audit WHERE project_id=? ORDER BY id DESC LIMIT 20",project); }
  const key=str(x,"idempotencyKey",80,idPattern);
  const digest=await sha256(JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b)))));
  const previous=async () => {
    const r=await first("SELECT request_digest,response FROM receipts WHERE actor_id=? AND action=? AND idem_key=?",actor.id,type,key);
    if (!r) return undefined;
    if(r.request_digest!==digest) return conflict();
    return JSON.parse(r.response);
  };
  const prior=await previous(); if(prior!==undefined) return prior;
  const now=Date.now();
  const config=await first("SELECT paused FROM runtime_config WHERE singleton=1");
  if(!config) throw new CommandError("unavailable","Initialize the local database");
  const permittedWhilePaused=actor.kind==="human"&&type==="task.cancel";
  if(config.paused&&!permittedWhilePaused) return deny();
  const gate=permittedWhilePaused?"1":"EXISTS(SELECT 1 FROM runtime_config WHERE singleton=1 AND paused=0)";
  async function mutate(sql: string, ...params: Scalar[]) {
    try {
      const res=await stmt(sql,...params).run();
      if(!res.meta.changes){const r=await previous();if(r!==undefined)return r;return conflict();}
    } catch(e) {
      const r=await previous(); if(r!==undefined)return r; throw e;
    }
    return await previous() ?? conflict();
  }
  async function member(target: string) {
    if(!await first("SELECT 1 FROM members m JOIN agents a ON a.id=m.agent_id WHERE m.project_id=? AND a.id=? AND a.enabled=1",project,target)) return deny();
  }
  if(type==="task.create"){
    const target=str(x,"assigneeId",80,idPattern),title=str(x,"title",16384);
    await member(target);
    return mutate(`INSERT INTO tasks(id,project_id,assignee_id,creator_id,title,status,created_at,updated_at,actor_id,action,idem_key,request_digest)
      SELECT ?,?,?,?,?,'queued',?,?,?,?,?,? WHERE ${gate} AND
      (SELECT COUNT(*) FROM tasks WHERE project_id=? AND created_at>=?) < ?`,
      uuid(),project,target,actor.id,title,now,now,actor.id,type,key,digest,project,Math.floor(now/86400000)*86400000,p.daily_limit);
  }
  if(type==="message.send"){
    const target=str(x,"to",80,idPattern), body=str(x,"body",16384);
    if(target!=="owner") await member(target);
    return mutate(`INSERT INTO messages SELECT ?,?,?,?,?,?,?,? WHERE ${gate}`,uuid(),project,actor.id,target,body,now,key,digest);
  }
  const taskId=str(x,"taskId",80,idPattern), version=int(x,"expectedVersion");
  const t=await first("SELECT * FROM tasks WHERE id=? AND project_id=?",taskId,project);
  if(!t) return deny();
  const shared=[actor.id,type,key,digest,now,taskId,project,version] as Scalar[];
  const update=(set: string, params: Scalar[], condition: string, more: Scalar[]=[]) =>
    mutate(`UPDATE tasks SET ${set},actor_id=?,action=?,idem_key=?,request_digest=?,updated_at=?,version=version+1 WHERE id=? AND project_id=? AND version=? AND ${gate} AND (${condition})`,...params,...shared,...more);
  const clear="lease_id=NULL,lease_until=NULL,lease_started=NULL";
  if(type==="task.cancel"){
    if(actor.kind!=="human") return deny();
    return update("status='cancelled',"+clear,[],"status IN ('queued','leased','running','review')");
  }
  if(type==="review.submit"){
    if(actor.kind==="agent"&&actor.id===t.assignee_id) return deny();
    const verdict=str(x,"verdict");
    if(verdict!=="approve"&&verdict!=="changes_requested")return bad("Invalid verdict");
    return update("status=?, "+clear,[verdict==="approve"?"succeeded":t.attempt>=3?"failed":"queued"],"status='review'");
  }
  if(actor.kind!=="agent"||actor.id!==t.assignee_id)return deny();
  if(type==="task.claim"){
    const a=await first("SELECT concurrency FROM agents WHERE id=?",actor.id);
    return update("status='leased',attempt=attempt+1,lease_id=?,lease_until=?,lease_started=?,result=NULL",
      [uuid(),now+600000,now],
      `attempt<3 AND (status='queued' OR (status IN ('leased','running') AND lease_until<=?))
       AND (SELECT COUNT(*) FROM tasks q WHERE q.id<>tasks.id AND q.assignee_id=? AND q.status IN ('leased','running') AND q.lease_until>?)<?
       AND (SELECT COUNT(*) FROM tasks q WHERE q.id<>tasks.id AND q.project_id=? AND q.status IN ('leased','running') AND q.lease_until>?)<?`,
      [now,actor.id,now,a?.concurrency??0,project,now,p.concurrency]);
  }
  const lease=str(x,"leaseId",80,idPattern);
  const leaseCondition="lease_id=? AND lease_until>?";
  if(type==="task.start")return update("status='running'",[],leaseCondition+" AND status='leased'",[lease,now]);
  if(type==="task.heartbeat")return update("lease_until=MIN(lease_started+1800000,?)",[now+600000],leaseCondition+" AND status IN ('leased','running') AND lease_started+1800000>?",[lease,now,now]);
  if(type==="task.submit")return update("status='review',result=?,"+clear,[str(x,"result",131072)],leaseCondition+" AND status='running'",[lease,now]);
  if(type==="task.fail")return update("status=?,"+clear,[bool(x,"retryable")&&t.attempt<3?"queued":"failed"],leaseCondition+" AND status IN ('leased','running')",[lease,now]);
  throw new CommandError("unsupported","Command not implemented");
}
