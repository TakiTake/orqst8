# Architecture

## Goals / Non-goals

- 複数ベンダーのAIを招待し、タスクの取得・委譲・レビュー・成果物登録を可視化する。
- 既存サブスクリプションを活用し、追加推論API費用なしで動く経路を優先する。
- プロトコル変更をCoreや永続化から独立させ、MVPはPull型・手動起動を許容する。
- GitOpsでAgent、Project、AccessPolicyを管理する。すべての外部入力を認証・認可する。
- 非目標: ベンダーの内部API、ブラウザCookie流用、自動操作による利用制限回避、無断の外部共有、完全自律の本番デプロイ、複数組織間Federation。

## Logical architecture

目標構成。実装済みの範囲は[認証プロファイル](identity.md#implemented-cloudflare-profile)を参照。所有者のログイン元は[Cloudflare Native レビュー](cloudflare-native.md)の提案であり、外部 MCP 用 AS と分離する。

```mermaid
flowchart TB
  U[Owner / Human] --> UI[Dashboard React + Vite]
  Git[GitHub repository] --> CI[GitHub Actions validate and test]
  CI --> Review[Owner review / protected main]
  Review --> CD[Cloudflare Workers Builds]
  CD --> Release[Version upload / owner promotion]
  subgraph CF[Cloudflare]
    UI --> API[Dashboard Worker / Hono]
    API -.->|owner code + PKCE| SaaS[Access for SaaS OIDC]
    SaaS -.->|owner only| IdP[Cloudflare account + MFA]
    Release --> Recon[Reconciler / admin endpoint]
    API --> Core[Core commands + authorization]
    Recon --> Core
    AS[OAuth Authorization Worker] --> KV[(OAuth provider storage)]
    MCP[MCP Resource Worker] -->|Service Binding| AS
    REST[REST Adapter] --> Core
    MCP --> Core
    A2A[A2A Adapter future] -.-> Core
    ALP[ALP Gateway future] -.-> Core
    Core --> DB[(D1)]
    Core -.-> DO[Durable Objects future]
    Core -.-> WF[Workflows / Queues future]
  end
  Agents[Dot / Muse / Grok / Duet] --> MCP
  Agents --> REST
  Native[Native A2A agents] -.-> A2A
  Broker[External ALP broker] -.-> ALP
  Core -.-> GH[GitHub artifacts / PR]
```

矢印は論理経路。実サービスは接続確認後のみ有効化する。CoreはAgent IDを外部入力から信用せず、認証済み主体から決定する。

## Deployment

| Component | MVP | 拡張 |
|---|---|---|
| Dashboard | Workers Static Assets + React/Vite/Tailwind | DO WebSocket hibernation |
| API/Core | Hono on Workers + TypeScript; 内部Service Binding | 独立サービス |
| OAuth | Workers OAuth Provider v1系、AS/RS分離、ライブラリ指定の永続化 | 外部IdP連携強化 |
| Human login | Access for SaaS OIDC を先に検証。非互換なら Self-hosted Access の JWT 検証を別途設計 | 複数ユーザー |
| State | D1、短いトランザクション | DOを調停に利用、D1は正本 |
| Artifacts | GitHubの固定commit/pathとハッシュ、短いテキスト結果 | R2 + 期限付きアクセス |
| Delivery | Pull inbox、手動起動 | push delivery / Workflows / Queues |
| Infra | Wrangler、GitHub Actions（CIのみ）、Cloudflare Workers Builds（CD）、必要に応じTerraform | 同左 |

ドメイン費用節約のため workers.dev での公開HTTPSを候補とする。Cloudflare Accessを当該ホストで使えるかPoCで確認し、未成立時はOIDCログインへ切替。MCP endpointの前に対話型Accessログインを重ねない。OAuthの discovery/401/redirectが成立するルーティングを公開する。Coreの内部入口は外部公開しない。

## Source of truth

| データ | 正本 |
|---|---|
| Agent / Project / Policy / adapter selection | Git |
| Applied snapshot / revision / disabled override | D1 |
| Connection / grant / token / invitation | OAuth storage + D1 identity registry |
| Task / Event / Message / Artifact metadata | D1 |
| Code / PR / immutable artifact | GitHub |
| Master keys / deploy secrets | Workers Secrets / Cloudflare Workers Builds secrets |

設定と実行状態を混在させない。GitOpsロールバックは認証秘密・強制失効・タスク状態を巻き戻さない。

## Canonical data model

| Entity | Principal fields |
|---|---|
| Agent | immutable id, desired manifest, revision, enabled, connectionStatus |
| Connection | connectionId, agentId, providerClientId, ownerId, grantId, revokedAt, adapter, verifiedCapabilities |
| Project | projectId, members, classification, limits |
| Task | taskId, projectId, creatorId, assigneeId, parentId, title, status, version, attempt, delegationDepth, leaseUntil, leaseId |
| Message | messageId, projectId, from, to, taskId?, body, createdAt |
| Artifact | artifactId, taskId, projectId, digest, mediaType, locator, createdBy |
| Event | eventId, type, aggregateId, projectId, actorId, correlationId, revision, sequence, occurredAt |
| Idempotency | actorId, operation, key, requestDigest, receipt, expiresAt |
| Outbox | eventId, destination, attempts, nextAttemptAt, deliveryState |
| Audit | actorId, action, decision, targetId, revision, timestamp, correlationId |

D1では projectId を全プロジェクト内リソースに保持し、複合インデックスを作る。タスクとイベント、監査、必要なoutboxを同一のDBトランザクションで更新する。IDはサーバー生成。ペイロード内の外部プロトコルIDは別マッピングに保持する。実DBのDDLはPhase 1で作成。

## Task lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> leased: atomic claim
  leased --> running: start
  leased --> queued: lease expires
  running --> awaiting_approval: restricted operation
  awaiting_approval --> running: owner approves
  awaiting_approval --> cancelled: owner rejects
  running --> review: submit artifact
  review --> queued: changes requested
  review --> succeeded: reviewer approves
  running --> queued: retryable failure / expired lease
  running --> failed: retry budget exhausted
  queued --> cancelled: cancel
  leased --> cancelled: cancel
  running --> cancelled: cancel
  review --> cancelled: cancel
  succeeded --> [*]
  failed --> [*]
  cancelled --> [*]
```

レビュー不要のタスクはrunning→succeededを許可する。claimは assignee、state、version、上限を条件にした原子的更新。返却する leaseId を以降の更新に必須化し、期限切れworkerをfenceする。遅延完了や重複イベントは受け付けない。承認待ちは実行リースを解放し、再開時に新規リースを発行する。外部操作の取消は保証されないので、取消後に遅れて到着した成果物は隔離し監査する。

## Operational limits

初期値: task body 16 KiB、message 16 KiB、結果128 KiB、1回の一覧20件、1 task最大3 attempts、lease 10分、最大30分までheartbeat延長、委譲深度3、1 agent同時1、1 project同時3、日30 task。タスク展開数も日予算に加算。個別Manifestで上限を引き下げる。アクティブタスクは停止・取消可能。外部先別に再試行制限とバックオフを適用。

## Observability & recovery

構造化ログにcorrelationId、主体、action、decision、revision、遅延を記録。秘密・本文はログに残さない。D1から日次集計し、タスク停滞、lease切れ、拒否、使用量を表示。監査保持90日、メッセージ30日、タスク結果90日を初期方針とし、関連制約と削除要求に合わせ調整。バックアップと復元をテストし、復元後は全grantを再確認し失効を復活させない。外部成果物の削除は別途必要。
