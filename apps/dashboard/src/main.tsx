/// <reference types="vite/client" />
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { createDemo } from "./preview";
// Enabled only by scripts/ui-preview/build.mjs. Vite always sets this to false.
declare const ORQ_UI_PREVIEW: boolean;
const demo = ORQ_UI_PREVIEW ? createDemo() : undefined;
type Project = {id:string;display_name:string;classification:string};
type Task = {id:string;assignee_id:string;title:string;status:string;version:number;attempt:number;result:string|null};
type Message = {id:string;sender_id:string;recipient_id:string;body:string};
const production = import.meta.env.MODE === "cloudflare";
const initialAgent = ORQ_UI_PREVIEW ? "writer" : production ? "" : "local-mock";
function Dashboard(){
  const [token,setToken]=useState(""),[actor,setActor]=useState(""),[projects,setProjects]=useState<Project[]>([]),
    [project,setProject]=useState(""),[tasks,setTasks]=useState<Task[]>([]),[messages,setMessages]=useState<Message[]>([]),
    [title,setTitle]=useState(""),[assignee,setAssignee]=useState(initialAgent),[recipient,setRecipient]=useState(initialAgent),
    [body,setBody]=useState(""),[status,setStatus]=useState(""),[config,setConfig]=useState<{revision:string;paused:number}|null>(null),
    [leases,setLeases]=useState<Record<string,string>>({}),[result,setResult]=useState(""),[busy,setBusy]=useState(false);
  async function call<T>(input:Record<string,unknown>):Promise<T>{
    if(ORQ_UI_PREVIEW) return demo!(input) as T;
    const response=await fetch("/api/commands",{method:"POST",headers:{"Content-Type":"application/json",...(!production && {"Authorization":"Bearer "+token})},body:JSON.stringify(input)});
    const data=await response.json() as {ok:boolean;value:T;message?:string;code?:string};if(production && response.status===401){setActor("");throw Error("ログインしてください");}if(!response.ok||!data.ok)throw Error(data.message||data.code||"Request failed");return data.value;
  }
  async function refresh(id:string){
    const [t,m]=await Promise.all([call<Task[]>({type:"inbox.list",projectId:id}),call<Message[]>({type:"messages.list",projectId:id})]);
    setTasks(t);setMessages(m);
  }
  async function run(fn:()=>Promise<void>){
    if(busy)return;setBusy(true);setStatus("");try{await fn();}catch(e){setStatus(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}
  }
  async function login(){
    const who=await call<{id:string}>({type:"whoami"});const p=await call<Project[]>({type:"projects.list"});
    setActor(who.id);setProjects(p);setProject(p[0]?.id||"");if(p[0])await refresh(p[0].id);
    if(who.id==="owner")setConfig(await call({type:"config.get"}));
  }
  async function write(input:Record<string,unknown>){
    const receipt=await call<{id:string;leaseId?:string}>({...input,projectId:project,idempotencyKey:crypto.randomUUID()});
    if(receipt.leaseId)setLeases(old=>({...old,[receipt.id]:receipt.leaseId!}));
    await refresh(project);return receipt;
  }
  const taskCommand=(task:Task,type:string,extra:Record<string,unknown>={})=>run(async()=>{await write({type,taskId:task.id,expectedVersion:task.version,...extra});});
  React.useEffect(()=>{if(production || ORQ_UI_PREVIEW) void run(login);},[]);
  async function logout(){
    if(ORQ_UI_PREVIEW){location.reload();return;}
    if(production){
      const response=await fetch("/auth/logout",{method:"POST"});
      if(!response.ok) throw Error("ログアウトできませんでした");
      location.replace("/");
      return;
    }
setActor("");setToken("");setProjects([]);setTasks([]);setMessages([]);setLeases({});setConfig(null);setProject("");}
  return <main><header><div className="brand">orqst<span>8</span></div><div className="tag">{ORQ_UI_PREVIEW?"UI PREVIEW · サンプルデータ":production?"OWNER CONSOLE":"LOCAL CONTROL PLANE · MOCK ONLY"}</div></header>
    {ORQ_UI_PREVIEW&&<p role="note">デモの変更は再読み込みで消えます。</p>}
    {!actor?ORQ_UI_PREVIEW?<p>読み込み中…</p>:<section><h1>AI Agent Control Plane</h1>{production?<form method="post" action="/auth/login"><button disabled={busy}>オーナーとしてログイン</button></form>:<><p>ローカル検証専用。発行した開発用トークンでログインしてください。</p><form onSubmit={e=>{e.preventDefault();void run(login);}}><label>開発用トークン<input type="password" value={token} autoComplete="off" onChange={e=>setToken(e.target.value)} required/></label><button disabled={busy}>ログイン</button></form></>}</section>:
      <><section className="toolbar"><div><small>PRINCIPAL</small><strong>{actor}</strong></div><label>Project<select disabled={busy} value={project} onChange={e=>{const id=e.target.value;void run(async()=>{await refresh(id);setProject(id);});}}>{projects.map(p=><option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label>
      {config&&<div><small>APPLIED CONFIG</small><strong>{config.revision}</strong><button disabled={busy} onClick={()=>void run(async()=>setConfig(await call({type:"config.pause",paused:!config.paused})))}>{config.paused?"再開":"一時停止"}</button></div>}
      <button disabled={busy} onClick={()=>void run(()=>refresh(project))}>更新</button><button disabled={busy} onClick={()=>void run(logout)}>{ORQ_UI_PREVIEW?"デモをリセット":"ログアウト"}</button></section>
      {actor==="owner"&&<section><h2>タスク作成</h2><form onSubmit={e=>{e.preventDefault();void run(async()=>{await write({type:"task.create",title,assigneeId:assignee});setTitle("");});}}><label>タイトル<input value={title} onChange={e=>setTitle(e.target.value)} required/></label><label>担当Agent<input value={assignee} onChange={e=>setAssignee(e.target.value)} required/></label><button disabled={busy||!project}>作成</button></form></section>}
      <section><h2>タスク <small>{tasks.length}件</small></h2>{!tasks.length?<p>タスクはありません。</p>:tasks.map(t=><article key={t.id}><div><strong>{t.title}</strong><p>{t.assignee_id} · v{t.version} · attempt {t.attempt}</p></div><span className="badge">{t.status}</span>{t.result&&<pre>{t.result}</pre>}
        <div className="buttons">{actor===t.assignee_id&&["queued","leased","running"].includes(t.status)&&<button disabled={busy} onClick={()=>taskCommand(t,"task.claim")}>Claim / Reclaim</button>}
        {actor===t.assignee_id&&t.status==="leased"&&leases[t.id]&&<button disabled={busy} onClick={()=>taskCommand(t,"task.start",{leaseId:leases[t.id]})}>Start</button>}
        {actor===t.assignee_id&&t.status==="running"&&leases[t.id]&&<><input placeholder="成果" value={result} onChange={e=>setResult(e.target.value)}/><button disabled={busy||!result} onClick={()=>taskCommand(t,"task.submit",{leaseId:leases[t.id],result})}>Submit</button></>}
        {t.status==="review"&&actor!==t.assignee_id&&<><button disabled={busy} onClick={()=>taskCommand(t,"review.submit",{verdict:"approve"})}>Approve</button><button disabled={busy} onClick={()=>taskCommand(t,"review.submit",{verdict:"changes_requested"})}>Request changes</button></>}
        {actor==="owner"&&["queued","leased","running","review"].includes(t.status)&&<button disabled={busy} onClick={()=>taskCommand(t,"task.cancel")}>Cancel</button>}</div></article>)}</section>
      <section><h2>メッセージ</h2><form onSubmit={e=>{e.preventDefault();void run(async()=>{await write({type:"message.send",to:recipient,body});setBody("");});}}><label>宛先<input value={recipient} onChange={e=>setRecipient(e.target.value)} required/></label><label>本文<input value={body} onChange={e=>setBody(e.target.value)} required/></label><button disabled={busy}>送信</button></form>
      {messages.map(m=><article key={m.id}><small>{m.sender_id} → {m.recipient_id}</small><p>{m.body}</p></article>)}</section></>}
    {status&&<p role="alert" className="error">{status}</p>}</main>;
}
createRoot(document.getElementById("root")!).render(<Dashboard/>);
