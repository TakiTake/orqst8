# Free-tier-first MVP roadmap

## 2026-12-31 改訂案

[公式根拠・費用・代替案](cloudflare-native.md) · [所有者が今行う確認](access-owner.md)

現状は owner 用 OIDC と読み取り限定の機械認証をローカルで検証した段階。既存 Worker と D1 の準備は本人報告。公開・自動デプロイ・外部 Agent は保留。現在の実装と将来の受入条件を区別する。

| 優先順 | 次の作業 | 次へ進む条件 |
|---|---|---|
| P0 所有者 | Cloudflare アカウント + MFA → Access SaaS OIDC のメタデータと本人限定ポリシーを確認 | Free のまま設定可能。互換性が不明ならここで止め、下記 P1 の検証設計だけに進む |
| P1 認証検証 | 専用 callback で安全に sub を確認する手段を別 PR で用意。実 IdP で署名、鍵更新、nonce、S256 + Basic、aud、別人拒否、失効を試験 | 検証結果を記録しログ漏えいなし。非互換なら Self-hosted Access の独立検証へ。公開や保護の緩和で回避しない |
| P2 閉じた初回リリース | 保護 main の CI → Workers Builds 候補 → 所有者の手動昇格。bootstrap、paused=1、データなしを維持 | 既存ルート、CPU、事前レート制限、秘密の扱い、拒否動作と復旧を確認。公開は別承認 |
| P3 Core + GitOps | Cloudflare 側で active version と信頼済み SHA を結び、D1 で CAS、監査、差し戻し、予算停止を実装 | 古い版・不正 snapshot を拒否。権限削除と再適用、2 project の隔離、衝突、冪等性、復元後の失効を実証してから実データを検討 |
| P4 個別接続 | 公式に対応が確認できる 1 client を隔離環境で検証。OAuth Provider v1 の AS/RS、最小 scope、機械の読み取りから開始 | 本人の同意と失効、共有 client 拒否、別 project 拒否。独立した 2 主体の実証まで複数 Agent 完成としない |
| P5 運用拡張 | 実測した競合・滞留・成果物サイズに応じ DO、Workflows、Queues、R2 を個別判断 | 追加費用なし、重複・再試行・停止・期限の試験に合格。推論、通知、SDLC、A2A は別提案 |

## Example load (future scenario, not measured or implemented)

4 agents, each polls once per 120 seconds *if supported*; 2 active dashboard hours per day at 30 seconds; 30 tasks/day at 20 logical calls/task. Estimate 2 Worker invocations/call (auth or internal calls) and 100 management/other invocations:
(4 × 720 + 240 + 600) × 2 + 100 = 7,540 Worker invocations/day, about 7.5% of free quota. Actual MCP exchanges, AS checks, internal bindings, retries, cron and logs must be measured. Assume 25 rows read per logical call and 10 rows written per mutating task call: ~93,000 reads, ~6,000 writes/day, before OAuth, index amplification, and background work. Idle polling not logged as audit write per poll; sample health and update lastSeen no more than once per 5 minutes. No guarantee of these figures.

CPU 10 ms/request is the key constraint: auth, parsing, validation/cryptography may exceed it. Measure actual deployed requests incl cold starts/large valid inputs; CI validates YAML/schema without deployment credentials; Cloudflare-side trusted publisher sends the bounded snapshot after approved promotion, and the server still validates strict canonical JSON. Break work into bounded transactions, do not weaken authentication. If workload cannot fit, stop/limit features or ask owner to approve paid plan; don't use retries to bypass quotas.

Budget: dashboard shows observed usage, warn at 60% and 80% of accounting budget; at 80% reject new nonessential tasks/dispatches, maintain owner stop/revocation while quota allows; if provider cap reached fail closed. Use exponential backoff+jitter, pull only when needed, ETag/cursors for UI, index project/status/assignee, no frequent full table scans. Rate limit before application where available. Provider spending caps may only cover certain products; separate limits for external APIs.

## Proposed repository layout on implementation

```
apps/dashboard/
apps/api-worker/
apps/auth-worker/
apps/mcp-worker/
packages/core/
packages/protocols/{mcp,rest,a2a,alp,mock}/
packages/identity/
packages/storage/
docs/
schemas/
manifests/
contracts/
tests/
infra/
.github/workflows/
wrangler.jsonc (per Worker)
```

## Definition of done (MVP)

- Owner authenticates, reviews desired vs actual configuration, revokes connection, pauses work.
- Per-agent and per-project controls work on all operations; no provider-specific object in Core.
- Each task has lease/version/idempotency, audit, durable state and manual fallback. Verified real connectors have evidence record. Unverified candidates remain disabled.
- GitHub CI validates manifests and tests; Cloudflare Workers Builds owns delivery of reviewed main. Owner-approved promotion precedes atomic desired-state apply; stale changes rejected. Documentation explains local/dev/prod separation.
- Free plan monitored with real measurements; 30-day retention/90-day audit policy implemented or explicitly reviewed. No automatic paid provisioning.
