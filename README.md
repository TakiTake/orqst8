# orqst8 — AI Agent Control Plane

[手動 Preview で合成タスクを往復する](docs/sandbox-preview.md)

[GitOps 初回登録とローカル Agent 試験](docs/demo-registration.md)
Cloudflare Native / GitOps / Protocol Agnostic

設計ベースライン v0.1 — 2026-12-29  
ステータス: ローカル MVP と Cloudflare 向け認証を実装。実環境未検証。

[初回リリース手順（所有者専用、CLI・iPhone）](docs/cloudflare-first-release.md) · [認証の実装範囲](docs/identity.md#implemented-cloudflare-profile)

本番用は `npm run check:cloudflare`（確認済み ORQ_D1_ID が必要）。ローカル実行には以下の npm コマンドを使用してください。

個人開発の複数AIを共通のタスク、メッセージ、成果物、認証・認可、監査で管理する。AIの推論実行は原則各サービスに委ね、Control PlaneにLLM API契約を必須としない。

## 設計書

| 文書 | 内容 |
|---|---|
| [Architecture](docs/architecture.md) | 境界、データモデル、タスクのライフサイクル |
| [ADR](docs/adr/README.md) | 主要な設計判断と代替案 |
| [Manifest仕様](docs/manifests.md) | 宣言的定義と検証ルール |
| [Protocol Adapter](docs/protocol-adapter.md) | MCP/A2A/ALP/RESTの分離、変更手順 |
| [Identity & Authorization](docs/identity.md) | OAuth、招待、権限、失効 |
| [GitOps Reconciliation](docs/gitops.md) | PR、適用、ドリフト、復旧 |
| [Cloudflare Delivery](docs/cloudflare-delivery.md) | Workers Builds、CD、昇格・マイグレーション |
| [Threat Model](docs/threat-model.md) | 脅威と対策、残余リスク |
| [MVP Roadmap](docs/roadmap.md) | 無料枠、段階的な開発、受入条件 |
| [タスクルームと協調設計](docs/task-room-orchestration.md) · [長期ロードマップ](docs/orchestration-roadmap.md) | 役割別の分析、計画の改訂、所有者の判断、独立レビュー（将来案） |
| [Provider Compatibility](docs/provider-compatibility.md) | 公式確認・報告・未検証の区別 |
| [References](docs/references.md) | 根拠資料 |
| [Validation](docs/validation.md) | 実施した検証と未実施の範囲 |

## コミット対象

- `docs/`: Markdown設計書（Mermaid対応）
- `schemas/`: JSON Schema Draft 2020-12
- `manifests/`: YAMLの例。実サービスはすべて enabled: false
- `contracts/protocol.ts`: TypeScriptの設計契約（実行実装ではない）
- `tests/validate_manifests.py`: Schema・相互参照の検証例

## 最初の作業

1. 設計書をレビューし、ADRを採択する。
2. リポジトリへ配置し、秘密値をGitに入れない。
3. Python 3に PyYAML と jsonschema を導入して `python tests/validate_manifests.py` を実行。
4. roadmap Phase 0 の公式機能確認と接続試験から着手する。

Gitは設定の唯一の正本。D1はランタイム状態と適用済み設定を保管し、OAuthトークンやタスクはGitOpsの対象外。外部エージェントを接続したり、Cloudflareにデプロイしたりする実装は本パッケージに含まない。

## ローカルMVP（Phase 1 の最初の実装）

実装中のローカル専用プレビューです。実プロバイダー接続や本番デプロイはまだ行いません。Gitの実サービスManifestは全て無効のままです。ローカルDBには別途合成データだけを投入します。

```sh
npm ci
npm run init:local
npm run dev
```

ブラウザで表示された localhost:8787 を開き、`.dev.vars` 内の `DEV_TOKENS` から owner または local-mock / local-reviewer / local-isolated の各トークンでログインします。トークンは開発専用で、ブラウザの永続ストレージやGitに保存しません。

Ownerで `default` プロジェクトにTask作成 → local-mockでClaim/Start/Submit → ownerまたはlocal-reviewerでReview。異なるProjectへのアクセス拒否、リース競合、再送の冪等性、Pauseも確認できます。

```sh
python -m pip install -r tests/requirements.txt
python tests/validate_manifests.py
python scripts/build-snapshot.py > /tmp/orqst8-snapshot.json
npm run typecheck
npm run build
npm test
```

[実装状況・セキュリティ境界・次の作業](docs/local-mvp.md) を参照してください。Cloudflareアカウントや有料サービスはこのローカル実行に不要です。
