import { useState } from "react";

type Plan = {
  status: "create" | "registered" | "blocked";
  revision: string;
  sha: string;
  contentHash: string;
  project: string;
  displayName: string;
  agent: string;
  dailyLimit: number;
  concurrency: number;
  permissions: string[];
  paused: number;
};

export function Registration({
  busy,
  call,
  run,
  login,
}: {
  busy: boolean;
  call: <T>(input: Record<string, unknown>) => Promise<T>;
  run: (fn: () => Promise<void>) => Promise<void>;
  login: () => Promise<void>;
}) {
  const [plan, setPlan] = useState<Plan>();
  const [sha, setSha] = useState("");
  const inspect = () =>
    run(async () => {
      setSha("");
      setPlan(undefined);
      setPlan(await call<Plan>({ type: "config.plan" }));
    });
  const apply = () =>
    run(async () => {
      if (plan?.status !== "create" || sha !== plan.sha) return;
      setPlan(undefined);
      setSha("");
      setPlan(
        await call<Plan>({
          type: "config.apply",
          expectedRevision: plan.revision,
          sha,
          contentHash: plan.contentHash,
        }),
      );
      await login();
    });
  return (
    <section className="registration">
      <h2>GitOps 初回登録</h2>
      <button disabled={busy} onClick={inspect}>
        差分を確認
      </button>
      <div aria-live="polite">
        {plan && (
          <>
            <p>
              現在 {plan.revision} · {plan.paused ? "停止中" : "稼働中"}
              <br />
              候補 {plan.sha}
              <br />
              SHA-256 {plan.contentHash}
            </p>
            <strong>
              {
                {
                  create: "追加予定",
                  registered: "登録済み",
                  blocked: "適用不可。現在の状態を確認してください。",
                }[plan.status]
              }
            </strong>
            <p>
              {plan.project}（{plan.displayName}）· public · 同時{" "}
              {plan.concurrency} 件 / 1日 {plan.dailyLimit} 件<br />
              {plan.agent} · developer · ローカル専用。外部接続なし。
              <br />
              {plan.permissions.join(", ")}
            </p>
          </>
        )}
      </div>
      {plan?.status === "create" && (
        <>
          <label>
            承認済み main の SHA（40文字）
            <input
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="off"
              value={sha}
              onChange={(e) => setSha(e.target.value)}
            />
          </label>
          <button disabled={busy || sha !== plan.sha} onClick={apply}>
            停止のまま登録
          </button>
        </>
      )}
    </section>
  );
}
