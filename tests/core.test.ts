import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { Miniflare } from "miniflare";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
const tokens=Object.fromEntries(["owner","local-mock","local-reviewer","local-isolated"].map(a=>[a,randomBytes(32).toString("base64url")]));
let mf:Miniflare;
let db:Awaited<ReturnType<Miniflare["getD1Database"]>>;
async function send(actor:string,cmd:Record<string,unknown>,host="localhost"){
  const r=await mf.dispatchFetch("http://"+host+"/api/commands",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+(tokens[actor]??"invalid")},body:JSON.stringify(cmd)});
  return {status:r.status,body:await r.json() as any};
}
const cmd=(type:string,extra:Record<string,unknown>={})=>({type,projectId:"default",idempotencyKey:randomUUID(),...extra});
beforeAll(async()=>{
  const bundled=await build({entryPoints:["apps/api-worker/src/index.ts"],bundle:true,write:false,format:"esm",platform:"browser",target:"es2022"});
  mf=new Miniflare({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:"2026-08-01",d1Databases:["DB"],bindings:{ORQ_ENV:"local",DEV_TOKENS:JSON.stringify(tokens)}});
  db=await mf.getD1Database("DB");
  for(const path of ["infra/migrations/0001_core.sql","infra/local-fixture.sql"]){
    const sql=(await readFile(path,"utf8")).replace(/^--.*$/gm,"");
    // A trigger body contains semicolons; match it as one statement.
    const statements=sql.match(/CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/g)??[];
    // Leading whitespace before CREATE TRIGGER must not split the trigger.
    // Tokenize via lines instead for deterministic migration parsing.
    let pending="",trigger=false;
    for(const line of sql.split("\n")){
      if(!pending.trim()&&line.trim().startsWith("CREATE TRIGGER"))trigger=true;
      pending+=line+"\n";
      if((trigger&&line.trim()==="END;")||(!trigger&&line.trim().endsWith(";"))){
        await db.prepare(pending.trim()).run();pending="";trigger=false;
      }
    }
    if(pending.trim())throw Error("Unparsed migration");
    expect(statements.length).toBeGreaterThan(0);
  }
},30000);
afterAll(async()=>{await mf?.dispose();});
describe("local worker + D1",()=>{
  it("rejects missing credentials and non-local requests",async()=>{
    expect((await send("unknown",{type:"whoami"})).status).toBe(401);
    const r=await mf.dispatchFetch("https://example.com/api/commands",{method:"POST"});
    expect(r.status).toBe(403);
    expect((await send("local-mock",{type:"whoami",actorId:"owner"})).status).toBe(400);
  });
  it("isolates projects and gives each mock its own principal",async()=>{
    expect((await send("local-mock",{type:"whoami"})).body.value.id).toBe("local-mock");
    expect((await send("local-isolated",{type:"inbox.list",projectId:"default"})).status).toBe(403);
    expect((await send("local-mock",{type:"inbox.list",projectId:"isolated"})).status).toBe(403);
    expect((await send("local-mock",cmd("task.create",{title:"unauthorized",assigneeId:"local-mock"}))).status).toBe(403);
    expect((await send("owner",cmd("task.create",{title:"cross project",assigneeId:"local-isolated"}))).status).toBe(403);
  });
  it("replays exact writes, fences duplicate claims and supports review",async()=>{
    const request=cmd("task.create",{title:"first",assigneeId:"local-mock"});
    const created=await send("owner",request);expect(created.status).toBe(200);
    const taskId=created.body.value.id;
    expect((await send("owner",request)).body.value.id).toBe(taskId);
    expect((await send("owner",{...request,title:"different"})).status).toBe(409);
    const claims=await Promise.all([send("local-mock",cmd("task.claim",{taskId,expectedVersion:1})),send("local-mock",cmd("task.claim",{taskId,expectedVersion:1}))]);
    expect(claims.map(r=>r.status).sort()).toEqual([200,409]);
    const leaseId=claims.find(r=>r.status===200)!.body.value.leaseId;
    expect((await send("local-reviewer",cmd("task.start",{taskId,expectedVersion:2,leaseId}))).status).toBe(403);
    expect((await send("local-mock",cmd("task.start",{taskId,expectedVersion:2,leaseId:"wrong"}))).status).toBe(409);
    expect((await send("local-mock",cmd("task.start",{taskId,expectedVersion:2,leaseId}))).status).toBe(200);
    expect((await send("local-mock",cmd("task.submit",{taskId,expectedVersion:3,leaseId,result:"done"}))).status).toBe(200);
    expect((await send("local-mock",cmd("review.submit",{taskId,expectedVersion:4,verdict:"approve"}))).status).toBe(403);
    expect((await send("local-reviewer",cmd("review.submit",{taskId,expectedVersion:4,verdict:"approve"}))).body.value.status).toBe("succeeded");
    expect((await send("owner",{type:"audit.list",projectId:"default"})).body.value.filter((r:any)=>r.target===taskId)).toHaveLength(5);
  });
  it("sends private project messages and blocks writes during pause",async()=>{
    const request=cmd("message.send",{to:"local-reviewer",body:"sample"});
    expect((await send("local-mock",request)).status).toBe(200);
    expect((await send("local-mock",request)).status).toBe(200);
    expect((await send("local-reviewer",{type:"messages.list",projectId:"default"})).body.value).toHaveLength(1);
    expect((await send("local-mock",cmd("message.send",{to:"local-isolated",body:"no"}))).status).toBe(403);
    expect((await send("owner",{type:"config.pause",paused:true})).status).toBe(200);
    expect((await send("local-mock",cmd("message.send",{to:"owner",body:"paused"}))).status).toBe(403);
    expect((await send("owner",{type:"config.pause",paused:false})).status).toBe(200);
  });
});
