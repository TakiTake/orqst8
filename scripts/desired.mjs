import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const hash = (data) => createHash("sha256").update(data).digest("hex");

// CI regenerates the projection with the strict YAML/schema validator. Builds
// must see exactly the same file set and bytes; no runtime YAML parser or fetch.
export function desired(sha) {
  const { sources, ...bundle } = JSON.parse(
    readFileSync("demo.snapshot.json", "utf8"),
  );
  const files = readdirSync("manifests", { recursive: true })
    .filter((p) => p.endsWith(".yaml"))
    .map((p) => "manifests/" + p);
  if (
    !/^[a-f0-9]{40}$/.test(sha) ||
    files.length !== Object.keys(sources).length ||
    files.some((file) => hash(readFileSync(file)) !== sources[file]) ||
    hash(JSON.stringify(bundle.documents)) !== bundle.contentHash
  )
    throw Error(
      "Snapshot mismatch. Validate and regenerate demo.snapshot.json.",
    );
  console.log("demo-sandbox", sha, bundle.contentHash);
  return JSON.stringify(JSON.stringify({ ...bundle, sha }));
}

export function buildDefine(env) {
  if (!env.WORKERS_CI && !env.WORKERS_CI_BRANCH && !env.WORKERS_CI_COMMIT_SHA)
    return {};
  if (
    env.WORKERS_CI !== "1" ||
    env.WORKERS_CI_BRANCH !== "main" ||
    env.WORKERS_CI_COMMIT_SHA !==
      execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
  )
    throw Error("Expected Workers Builds checkout of main");
  return { ORQ_DESIRED: desired(env.WORKERS_CI_COMMIT_SHA) };
}
