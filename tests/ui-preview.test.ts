import { expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, symlinkSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createDemo } from "../apps/dashboard/src/preview";

it("keeps preview writes private to a single page", () => {
  const first = createDemo(),
    other = createDemo();
  const projectId = "release";
  const read = { type: "inbox.list", projectId };
  const initial = other(read);
  first({
    type: "task.create",
    projectId,
    title: "private",
    assigneeId: "writer",
  });
  expect(first(read)).not.toEqual(initial);
  expect(other(read)).toEqual(initial);
  expect(createDemo()(read)).toEqual(initial);
  expect(() => first({ type: "admin" })).toThrow();
});

it("builds a preview-only, Access-protected Worker with no production bindings or API", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "orq-ui-"));
  for (const name of ["apps", "scripts", "node_modules"])
    symlinkSync(resolve(name), join(cwd, name), "dir");
  const aud = randomBytes(32).toString("hex");
  const email = "reviewer@example.invalid";
  function build(owner: string) {
    return spawnSync(process.execPath, ["scripts/ui-preview/build.mjs"], {
      cwd,
      env: {
        PATH: process.env.PATH,
        UI_ACCESS_AUD: aud,
        UI_OWNER_EMAIL: owner,
      },
      encoding: "utf8",
    });
  }
  const result = build(email);
  expect(result.status, result.stderr).toBe(0);
  const dir = join(cwd, ".ui-preview/remote");
  const file = join(dir, "wrangler.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  expect(config).toEqual({
    name: "orqst8-ui-preview",
    main: "worker.mjs",
    compatibility_date: "2026-08-01",
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: false },
    previews: { vars: { UI_OWNER: expect.stringMatching(/^[a-f0-9]{64}$/) } },
  });
  const { default: worker } = await import(
    /* @vite-ignore */ pathToFileURL(join(dir, "worker.mjs")).href
  );
  const identity = { aud, getIdentity: async () => ({ email }) };
  const env = config.previews.vars;
  const get = (
    path: string,
    access: unknown = identity,
    bindings = env,
    method = "GET",
  ) =>
    worker.fetch(
      new Request("https://example.invalid" + path, { method }),
      bindings,
      { access },
    );
  for (const path of ["/", "/ui.js", "/ui.css"]) {
    expect((await get(path, null)).status).toBe(403);
    expect((await get(path, { ...identity, aud: "other" })).status).toBe(403);
    expect(
      (
        await get(path, {
          aud,
          getIdentity: async () => ({ email: "other@example.invalid" }),
        })
      ).status,
    ).toBe(403);
    expect((await get(path, identity, {})).status).toBe(403);
    const response = await get(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "connect-src 'none'",
    );
    const body = await response.text();
    for (const term of [
      aud,
      email,
      "/api/",
      "/auth/",
      "Bearer ",
      "fetch(",
      "local-mock",
      "DEV_TOKENS",
      "localStorage",
      "sessionStorage",
    ])
      expect(body.includes(term), term).toBe(false);
  }
  expect((await get("/api/commands", identity, env, "POST")).status).toBe(404);
  expect((await get("/auth/login")).status).toBe(404);
  expect(build("").status).not.toBe(0);
  expect(existsSync(file)).toBe(false);
});
