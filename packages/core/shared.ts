export interface Actor { id: string; kind: "human" | "agent" }
export interface Env { DB: D1Database; ASSETS: Fetcher; ORQ_ENV?: string }
const bytes = new TextEncoder();
export async function sha256(value: string) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.encode(value)))].map(b => b.toString(16).padStart(2,"0")).join("");
}
