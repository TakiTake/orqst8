import { build } from "esbuild";
import { createHash } from "node:crypto";
import { rm, mkdir, readFile, writeFile, copyFile } from "node:fs/promises";

const local = process.argv[2] === "--local";
const dir = local ? ".ui-preview/local" : ".ui-preview/remote";
await rm(dir + "/wrangler.json", { force: true });
const aud = local ? "local-ui" : process.env.UI_ACCESS_AUD;
const email = local ? "viewer@example.invalid" : process.env.UI_OWNER_EMAIL;
if (
  !aud ||
  !email ||
  !/^[^\s@]+@[^\s@]+$/.test(email) ||
  (!local && !/^[a-f0-9]{64}$/.test(aud))
)
  throw Error(
    "Set UI_ACCESS_AUD and UI_OWNER_EMAIL after configuring Previews only",
  );
const owner = createHash("sha256")
  .update(aud + "\n" + email.toLowerCase())
  .digest("hex");

const result = await build({
  entryPoints: ["apps/dashboard/src/main.tsx"],
  outdir: dir,
  bundle: true,
  write: false,
  format: "esm",
  minify: true,
  jsx: "automatic",
  target: "es2022",
  define: {
    ORQ_UI_PREVIEW: "true",
    "import.meta.env.MODE": '"ui-preview"',
    "process.env.NODE_ENV": '"production"',
  },
});
const get = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
const html = (await readFile("apps/dashboard/index.html", "utf8"))
  .replace("/src/main.tsx", "/ui.js")
  .replace("</head>", '<link rel="stylesheet" href="/ui.css"></head>');
const files = {
  "/": ["text/html", html],
  "/ui.js": ["text/javascript", get(".js")],
  "/ui.css": ["text/css", get(".css")],
};
if (
  ["/api/", "/auth/", "Bearer ", "fetch(", "local-mock"].some((s) =>
    files["/ui.js"][1].includes(s),
  )
)
  throw Error("Unexpected API in UI preview");
await mkdir(dir, { recursive: true });
await copyFile("scripts/ui-preview/worker.mjs", dir + "/worker.mjs");
await writeFile(dir + "/files.mjs", "export default " + JSON.stringify(files));
const config = {
  name: "orqst8-ui-preview",
  main: "worker.mjs",
  compatibility_date: "2026-08-01",
  workers_dev: false,
  preview_urls: false,
  observability: { enabled: false },
  ...(local
    ? {
        access: { dev: { aud, identity: { email } } },
        vars: { UI_OWNER: owner },
      }
    : { previews: { vars: { UI_OWNER: owner } } }),
};
await writeFile(dir + "/wrangler.json", JSON.stringify(config, null, 2) + "\n");
