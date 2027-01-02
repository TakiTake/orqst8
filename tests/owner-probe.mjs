import { validate, inspect } from "../apps/owner-probe/tool.mjs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const observability = {
  enabled: false,
  logs: { enabled: false, invocation_logs: false },
  traces: { enabled: false },
};
const bundle = { schemaVersion: 1 };
const config = {
  name: "orqst8-sandbox",
  main: "../apps/sandbox/owner.ts",
  compatibility_date: "2026-08-01",
  workers_dev: false,
  preview_urls: true,
  observability,
  previews: {
    observability,
    d1_databases: [
      {
        binding: "DB",
        database_id: randomUUID(),
        database_name: "orqst8-sandbox-trial",
      },
    ],
    vars: {
      HOST: "trial-orqst8-sandbox.test.workers.dev",
      TEAM: "test",
      AUD: "a".repeat(64),
      OWNER_HASH: "b".repeat(64),
      SERVICE_HASH: "c".repeat(64),
    },
    define: {
      ORQ_DESIRED: JSON.stringify(
        JSON.stringify({
          ...bundle,
          sha: "0f0ae1e9291b426d718f59205e2478ffbc4f2b3a",
        }),
      ),
    },
  },
};
const out = validate(config, bundle);
assert.deepEqual(Object.keys(out.previews).sort(), ["observability", "vars"]);
assert.deepEqual(Object.keys(out.previews.vars).sort(), [
  "AUD",
  "HOST",
  "OWNER_HASH",
  "TEAM",
  "UNTIL",
]);
for (const bad of [
  { name: "orqst8" },
  { workers_dev: true },
  { preview_urls: false },
  { vars: {} },
  { previews: { ...config.previews, define: {} } },
])
  assert.throws(() => validate({ ...config, ...bad }, bundle));
process.env.CLOUDFLARE_ACCOUNT_ID = "1".repeat(32);
const fake = () => JSON.stringify({ type: "oauth", token: "test-only" });
assert.equal(
  await inspect(fake, async (url, opts) => {
    assert.equal(
      url,
      "https://api.cloudflare.com/client/v4/accounts/" +
        "1".repeat(32) +
        "/workers/scripts/orqst8-sandbox/subdomain",
    );
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    return Response.json({
      success: true,
      result: { enabled: false, previews_enabled: true },
    });
  }),
  "PARENT_OFF_PREVIEWS_ON",
);
await assert.rejects(
  inspect(
    () => JSON.stringify({ type: "api_key" }),
    () => {
      throw Error();
    },
  ),
);

import { repin } from "../scripts/repin-sandbox.mjs";
const pin = "1".repeat(40);
const { main, previews, ...common } = config;
const files = {
  owner: JSON.stringify(config),
  agent: JSON.stringify({
    ...config,
    name: "orqst8-sandbox-agent",
    main: "../apps/sandbox/agent.ts",
    previews: {
      ...previews,
      define: {},
      vars: {
        HOST: "trial-orqst8-sandbox-agent.test.workers.dev",
        TEAM: "test",
        AUD: "e".repeat(64),
      },
    },
  }),
  database: JSON.stringify({
    ...common,
    name: "orqst8-sandbox-db",
    preview_urls: false,
    d1_databases: [
      { ...previews.d1_databases[0], migrations_dir: "migrations" },
    ],
  }),
};
const updated = repin(files, bundle, pin);
assert.equal(updated.agent, files.agent);
assert.equal(
  updated.owner,
  files.owner.replace("0f0ae1e9291b426d718f59205e2478ffbc4f2b3a", pin),
);
assert.equal(updated.probe.previews.d1_databases, undefined);
for (const k of ["owner", "agent", "database"]) {
  assert.throws(() =>
    repin(
      {
        ...files,
        [k]: files[k].replace(
          previews.d1_databases[0].database_id,
          randomUUID(),
        ),
      },
      bundle,
      pin,
    ),
  );
}
assert.throws(() => repin(files, { schemaVersion: 2 }, pin));
assert.throws(() => repin(files, bundle, "main"));
assert.throws(() =>
  repin(
    { ...files, agent: files.agent.replace("e".repeat(64), "a".repeat(64)) },
    bundle,
    pin,
  ),
);

import { retry } from "../scripts/retry-preview.mjs";
const prior = "0a2e840be14474d2cac8aa4f390ad24a5272c082";
const original = repin(files, bundle, prior);
const id = randomUUID(),
  prod = randomUUID();
const trial = {};
for (const key of ["owner", "agent", "database"]) {
  trial[key] = (key === "database" ? files[key] : original[key])
    .replace("orqst8-sandbox-trial", "orqst8-sandbox-trial-2")
    .replace(previews.d1_databases[0].database_id, id);
}
const result = retry(files, trial, bundle, pin, prod);
assert.equal(result.owner, trial.owner.replace(prior, pin));
assert.equal(result.agent, trial.agent);
assert.throws(() => retry(files, trial, bundle, pin, id));
assert.throws(() => retry(files, trial, bundle, pin, undefined));
for (const key of Object.keys(trial)) {
  assert.throws(() =>
    retry(
      files,
      { ...trial, [key]: trial[key].replace(id, randomUUID()) },
      bundle,
      pin,
      prod,
    ),
  );
}
assert.throws(() =>
  retry(
    files,
    { ...trial, owner: trial.owner.replace(prior, pin) },
    bundle,
    pin,
    prod,
  ),
);
