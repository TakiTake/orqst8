# orqst8

個人開発のタスクを、所有者と独立した権限を持つ Agent の間で受け渡すコントロールプレーン。Hono Worker と React の画面を使い、設定の正本は Git、適用状態・タスク・監査履歴は D1 に置きます。推論 API の契約なしで合成タスクを試せます。

## どこで何ができるか

| 環境 | 確認できたこと | 次に読むもの |
|---|---|---|
| ローカル | 一時 D1 で初回登録から成果の承認、失効・期限切れまで再現 | 下のクイックスタート |
| [Sandbox](docs/sandbox.md) | 専用の Workers Previews で汎用 CLI が合成タスクを取得・提出し、所有者が承認。試験済みの DB は履歴を保持 | 停止・失効の確認、未使用時だけの再試行 |
| [本番](docs/cloudflare-delivery.md) | 所有者の二段階の認証とスマホ表示を確認。main の GitOps コードは本番への追加 migration・昇格・初回登録が未実施 | 所有者専用のリリース手順 |

外部 AI 製品は無効です。CLI の成功は各製品の接続、MCP、自動起動やエージェント同士の協調を証明しません。[役割に基づく協調](docs/task-room-orchestration.md)は将来設計です。

## クイックスタート

リポジトリ直下で Node.js 24 または 26 と npm 11.19.1 を使用します。Cloudflare へのログインは不要です。

```bash
npm ci --include=dev && npm run demo:agent
```

Miniflare 上で所有者と Agent に別々の一時資格情報を発行します。最後に `succeeded` と `Revocation and expiry OK` を確認します。再実行すると新しい DB で始まります。

### ブラウザで試す

```bash
npm run init:local && npm run dev
```

同じ端末で http://localhost:8787 を開き、`.dev.vars` の `DEV_TOKENS` から開発用の主体を選びます。owner が default にタスクを作成し、local-mock が Claim → Start → Submit、owner または local-reviewer がレビューします。こちらは固定の開発用データを使います。実データや実際の資格情報を入力せず、ポートを公開したりローカル設定をデプロイしたりしないでください。

### 変更を検証する

```bash
(
 set -euo pipefail
 envdir=$(mktemp -d)
 python3 -m venv "$envdir"
 source "$envdir/bin/activate"
 python -m pip install -r tests/requirements.txt
 python tests/validate_manifests.py
 python scripts/build-snapshot.py --demo | diff -u demo.snapshot.json -
 npm run typecheck
 npm run build
 npm test
)
```

GitHub Actions は CI 専用です。本番は Cloudflare Workers Builds で候補を作成し、所有者が手動で昇格します。Sandbox の操作は cf、既存の本番配信は Wrangler を使います。

## 設計と判断の根拠

設計書には将来の要件も含みます。実際の運用範囲は上の環境別手順を参照してください。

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
| [タスクルームと協調設計](docs/task-room-orchestration.md) · [長期ロードマップ](docs/orchestration-roadmap.md) | 役割別の分析、計画の改訂、所有者の判断、独立レビュー（将来案） |
| [Provider Compatibility](docs/provider-compatibility.md) | 公式確認・報告・未検証の区別 |
| [References](docs/references.md) | 根拠資料 |
