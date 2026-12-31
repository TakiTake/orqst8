import { Hono } from "hono";
import { authenticate, isLocal, type Env } from "../../../packages/core/local-auth";
import { execute, CommandError } from "../../../packages/core/commands";
const app = new Hono<{ Bindings: Env }>();
app.use("*",async(c,next)=>{
  if(!isLocal(c.req.raw,c.env))return c.text("Local development only",403);
  await next();
  c.header("Cache-Control","no-store");
  c.header("X-Content-Type-Options","nosniff");
  c.header("Content-Security-Policy","default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  c.header("Referrer-Policy","no-referrer");
});
app.get("/api/health",c=>c.json({status:"ok",mode:"local-only"}));
app.post("/api/commands",async c=>{
  const actor=await authenticate(c.req.raw,c.env);
  if(!actor)return c.json({ok:false,code:"unauthenticated"},401);
  if(c.req.header("Content-Type")?.split(";")[0]!=="application/json")return c.json({ok:false,code:"invalid"},415);
  try {
    const reader=c.req.raw.body?.getReader();
    if(!reader)return c.json({ok:false,code:"invalid"},400);
    const chunks:Uint8Array[]=[];let length=0;
    for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;
      if(length>160*1024){await reader.cancel();return c.json({ok:false,code:"invalid"},413);}chunks.push(value);}
    const data=new Uint8Array(length);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
    let input:unknown;try{input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));}catch{return c.json({ok:false,code:"invalid"},400);}
    return c.json({ok:true,value:await execute(c.env,actor,input)});
  } catch(e) {
    if(e instanceof CommandError){
      const status=({invalid:400,forbidden:403,conflict:409,unsupported:400,unavailable:503} as const)[e.code];
      return c.json({ok:false,code:e.code,message:e.message},status);
    }
    return c.json({ok:false,code:"unavailable"},503);
  }
});
app.all("/api/*",c=>c.json({ok:false,code:"unsupported"},404));
app.get("*",c=>c.env.ASSETS.fetch(c.req.raw));
export default app;
