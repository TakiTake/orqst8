import { sha256, type Actor, type Env as Base } from "./shared";
export interface Env extends Base { DEV_TOKENS?: string }
function equal(a: string, b: string) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
export function isLocal(request: Request, env: Env) {
  return env.ORQ_ENV === "local" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
}
export async function authenticate(request: Request, env: Env): Promise<Actor | null> {
  if (!isLocal(request, env)) return null;
  const auth = request.headers.get("Authorization");
  if (!auth || !/^Bearer [A-Za-z0-9_-]{43}$/.test(auth)) return null;
  let tokens: Record<string,string>;
  try { tokens = JSON.parse(env.DEV_TOKENS ?? "{}"); } catch { return null; }
  if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) return null;
  const candidates = Object.entries(tokens);
  if (candidates.some(([id,value]) => !/^[a-z0-9-]{1,63}$/.test(id) || typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value))
    || new Set(candidates.map(([,v])=>v)).size !== candidates.length) return null;
  const hash = await sha256(auth.slice(7));
  for (const [id,token] of candidates) if (equal(hash,await sha256(token))) {
    if (id === "owner") return { id, kind: "human" };
    if (id === "demo-cli") {
      // Only the disposable harness installs this grant view.
      const grant = await env.DB.prepare("SELECT 1 FROM active_demo WHERE digest=?").bind(hash).first();
      if (!grant) return null;
    }
    const agent = await env.DB.prepare("SELECT id FROM agents WHERE id=? AND enabled=1").bind(id).first();
    return agent ? { id, kind: "agent" } : null;
  }
  return null;
}
