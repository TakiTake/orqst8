import { afterEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { registration } from "../packages/core/registration";
import snapshot from "../demo.snapshot.json";

afterEach(() => vi.unstubAllGlobals());

it.each(["hash", "reference", "permission", "sha", "missing"])(
  "rejects invalid build before D1 access: %s",
  async (kind) => {
    const bundle = { ...structuredClone(snapshot), sha: "a".repeat(40) };
    const policy = bundle.documents[0].spec;
    if (kind === "reference") policy.bindings![0].agent = "elsewhere";
    if (kind === "permission")
      policy.roles!.developer.allow.push("task:create");
    if (kind === "sha") bundle.sha = "main";
    bundle.contentHash = createHash("sha256")
      .update(JSON.stringify(bundle.documents))
      .digest("hex");
    if (kind === "hash") bundle.contentHash = "0".repeat(64);
    vi.stubGlobal(
      "ORQ_DESIRED",
      kind === "missing" ? undefined : JSON.stringify(bundle),
    );
    const prepare = vi.fn();
    await expect(
      registration({ prepare } as unknown as D1Database, {
        type: "config.plan",
      }),
    ).rejects.toThrow();
    expect(prepare).not.toHaveBeenCalled();
  },
);
