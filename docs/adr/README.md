# Architecture Decision Records

2026-12-29 / ADR-001〜012 Proposed。ADR-013はCD配置の決定を記録。承認者はリポジトリ所有者。採択後の変更は既存ADRを改変せず superseding ADR を追加する。

| ADR | 決定 | 理由 / 代替案 / 影響 |
|---|---|---|
| [001](001-cloudflare-native.md) Cloudflare Native | Workers、Static Assets、D1を基盤 | Scale-to-zeroと運用負担軽減。VM+Postgres、Temporalは初期不採用。CPU・サービス制限に依存する |
| [002](002-protocol-isolation.md) Protocol isolation | Ports & Adapters、Canonical Model | MCP/A2A/ALP/RESTの差を隔離。単一プロトコル固定より拡張可能だが変換・契約試験が必要 |
| [003](003-declarative-config.md) Declarative config | Agent/Project/PolicyをYAML+JSON Schema | PRレビュー・再現性。UIから直接設定を書き換えない |
| [004](004-gitops-reconcile.md) GitOps | Gitの完全snapshotとCAS revisionで適用 | イベント差分だけでは欠落時に危険。push+定期照合で収束。適用遅延あり |
| [005](005-agent-identity.md) Agent identity | 独立した内部主体とconnection、ごとにowner承認 | 共通APIキーを避ける。ベンダー固有の実行個体を証明できるとは限らない |
| [006](006-oauth-first.md) OAuth first | MCPはAuthorization Code+PKCE、AS/RS分離 | 自作OAuth実装を避ける。非対応REST用に制限付き個別トークン。クライアント互換検証が必要 |
| [007](007-secretless-git.md) Secretless Git | 参照のみGit、秘密はSecrets/専用ストレージ | 漏洩・履歴残存防止。Git暗号化方式も初期採用しない |
| [008](008-task-semantics.md) Durable task semantics | lease、CAS、idempotency、outbox | 重複や競合防止。exactly-once外部実行は保証せず、成果物重複排除 |
| [009](009-human-approval.md) Human approval | 重要な外部操作は人間の承認 | LLMの指示を権限にしない。無人運転率は低下 |
| [010](010-free-tier-first.md) Free-tier first | Pull、手動起動、D1、静的UIから | DO/Workflows/Queues/API推論は必要時に採用。無料上限超過で停止する可能性を受容 |
| [011](011-provider-verification.md) External service verification | 未検証の統合はdisabled、PoC実測で使用可 | 製品一般の機能を個別エージェントと混同しない。非公式手段を必須にしない |
| [012](012-single-owner.md) Single owner | 個人利用、プロジェクト境界で認可 | ALPの組織間Federationや多人数管理は延期。将来owner単位へ拡張 |
| [013](013-cloudflare-delivery.md) Cloudflare-side CD | GitHub ActionsはCI専用。Cloudflare Workers Buildsがmainからdelivery、昇格はowner承認 | Cloudflareの権限とビルド履歴を利用し、GitHubに本番デプロイトークンを置かない |

## ADR transition

Proposed → Accepted / Rejected → Superseded。採択条件は脅威モデルのレビュー、無料枠でのPoC、必要なクライアント接続試験。001/006/010は実測CPU制限やOAuth対応によって再評価する。
