import { Hono } from "hono";
import { authenticate, isLocal, type Env } from "../../../packages/core/local-auth";
import { command } from "./command-route";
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
  return command(c,actor);
});
app.all("/api/*",c=>c.json({ok:false,code:"unsupported"},404));
app.get("*",c=>c.env.ASSETS.fetch(c.req.raw));
export default app;
