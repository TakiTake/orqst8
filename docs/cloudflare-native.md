# Cloudflare Native 設計レビュー — 2026-12-31

**提案。** Cloudflare の機能で既存の責務を減らせる場合に採用する。最初の目標は、所有者だけが停止状態の画面を確認できること。次はレビュー済み設定の反映と失効、最後に外部接続。[所有者の次の作業](access-owner.md)・[改訂ロードマップ](roadmap.md)

対象は main `e3fd683`。[PR #3](https://github.com/TakiTake/orqst8/pull/3) のコードを確認。[PR #4](https://github.com/TakiTake/orqst8/pull/4) は調査時点で未マージの Cloud Shell 復旧手順。本人報告の Node 26 での成功と CI の Node 24 は区別する。Cloudflare への接続確認やリソース変更は行っていない。

以下のリンク先は調査時点の公式根拠。製品仕様と価格のみを確認済みとし、「採用」「保留」は設計判断。個別契約での利用可否、実測、連携の互換性は未検証。発表日を記載していない項目は現行ドキュメントを参照し、GA を推定しない。

## 認証は通信の向きで選ぶ

| 利用者と経路 | 公式仕様 | orqst8 での判断 |
|---|---|---|
| 人 → Dashboard | [Cloudflare IdP](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/) で本人確認し、[Access for SaaS](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/) が OIDC 発行者になる | 第一候補。既存の code + PKCE と D1 セッションを活用。Google 登録は保留。Access はログインを制御するが Worker への全リクエストを遮断する構成ではない。事前のレート制限と[互換性試験](access-owner.md)が必要 |
| 人 → 非公開アプリ | [Self-hosted Access の JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) は Cf-Access-Jwt-Assertion、team issuer、アプリ AUD、既定 RS256 では team の /cdn-cgi/access/certs を利用 | 次点。入口で制限できるため SaaS が非互換なら優先再検討。別 PR で JWT 検証、owner 固定、CSRF、失効、ログアウトを実装する。直接到達経路を閉じ、機械 API と MCP はホスト分離。SaaS の JWKS と混同しない |
| 専用機器 → API | [Access service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) は ID と secret で保護対象に接続 | 現行の RFC 9068 JWT の代替としては使わない。将来の閉域サービスに限り個別発行、期限・交換・失効を管理。所有者権限や Agent の同意を与えない |
| 自前クライアント → inbox | [現行コード](../apps/api-worker/src/production.ts) は owner と同一 issuer・鍵を使い、別 audience の at+jwt を要求 | 当面 machineAudience は未設定。Access SaaS が client_credentials、必要な claim と短寿命 token を発行する保証は未確認。専用 AS を使うなら issuer・鍵の分離を改修し、D1 の現行 grant、revision、公開区分、担当、停止を再検証 |
| 外部 MCP client → orqst8 | [2026-10-01 Workers OAuth Provider v1](https://developers.cloudflare.com/changelog/post/2026-10-01-workers-oauth-provider-1x/) は AS と RS を分離し Service Binding で検証。[MCP 2026-07-28 認可](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) の CIMD、issuer 識別、旧 DCR をサポート | 将来の限定検証。所有者ログインを AS の本人確認に再利用できるか試験。個別招待、同意、resource・redirect 固定、S256、scope、再利用拒否、失効を確認。DCR は必要時のみ。既存の owner cookie や上流 token は転送しない |
| 管理者 → 複数 MCP | [Access MCP portals は 2026-09-24 GA](https://developers.cloudflare.com/changelog/post/2026-09-24-mcp-portals-ga/) で許可サーバー集約・活動記録が可能 | 単一サーバーでは保留。プラン別のログ・DLP・保持費は要確認。Portal は個別 grant とプロジェクト認可を代行しない |
| Worker → 外部 API | [2026-12-16 発表](https://developers.cloudflare.com/changelog/post/2026-12-16-federated-credential-bindings/) の [federated_credentials](https://developers.cloudflare.com/workers/configuration/federated-credentials/) は Beta。AWS、Google Cloud、Anthropic、OpenAI 向けの交換・署名を Worker 外で処理。[oidc_tokens](https://developers.cloudflare.com/workers/configuration/federated-credentials/oidc-tokens/) では Worker 自身が短命 JWT を取得 | 外向き処理が生じた時に検討。前者を優先し、後者では送信先と audience を固定し、受信側で issuer・subject を限定する。Free 適用、CLI 対応、外部 API 課金を確認するまで導入しない。人間の OIDC や外部 Agent の認証には流用しない |

ADR-005/006/009/011/012 に従い、本人 → 同意 → grant → connection → Agent を分離。実効権限は token scope、本人の承認、現在の D1 ポリシー、操作対象の共通部分に限定する。新しい MCP 版の採用時は[公式ライブラリ](https://github.com/cloudflare/workers-oauth-provider)と仕様の両方を再照合する。[接続候補表](provider-compatibility.md)の Dot、Muse、Grok Bot、Duet は全て無効。個別製品・プランの公式証拠と実機試験が揃うまで手動運用。モデル API の認証対応から個人向け製品の接続可否は推定しない。

## Free の設計上限と導入条件

ADR-001/008/010 の範囲。以下は見積り用の抜粋で、契約全体の上限保証ではない。追加の有料プラン・外部サービスは自動許可しない。

| サービスと公式料金表 | Free の主な制約 | 採否と導入条件 |
|---|---|---|
| [Workers / Static Assets](https://developers.cloudflare.com/workers/platform/pricing/) | 10 万リクエスト/日、CPU 10 ms/呼出 | 現行を維持。run_worker_first のため画面配信も Worker 実行を予算化。JWKS 初回・再取得、ログイン、拒否時の CPU を実測。超過時は公開を保留 |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) | 読取 500 万行/日、書込 10 万行/日、合計 5 GB | 正本。権限はプライマリで照会。索引、セッション掃除、監査の書込と復元時の失効再適用を試験 |
| [KV](https://developers.cloudflare.com/kv/platform/pricing/) | 読取 10 万、書込 1,000/日。[結果整合性](https://developers.cloudflare.com/kv/concepts/how-kv-works/) | OAuth Provider 導入時に選択版の保存要件を確認。token 更新を含む書込を測定し、即時拒否は D1 に残す |
| [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) | Free は SQLite、10 万要求/日、13,000 GB-s/日 | D1 の条件付き更新で競合を処理できない場合に限りプロジェクト別調停を検討。障害復旧時も D1 と二重管理しない |
| [Workflows](https://developers.cloudflare.com/workflows/reference/pricing/) | Workers と要求枠共有、3,000 steps/日、1 GB-month | 承認待ちや長時間の再試行が必要になれば検討。再開時にも権限・期限・承認対象を照合 |
| [Queues](https://developers.cloudflare.com/queues/platform/pricing/) | 標準 1 万 operations/日 | 通知の集中時に検討。送受信・削除・再試行を別計上し、重複排除と失敗隔離を先に実装 |
| [R2](https://developers.cloudflare.com/r2/pricing/) | Standard 月 10 GB-month、Class A 100 万・B 1,000 万回 | 大きな成果物のみ。契約と超過課金を確認するまで保留。非公開、D1 で毎回認可、保存期限を設定 |
| [AI Gateway](https://developers.cloudflare.com/ai-gateway/reference/pricing/) / [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | Gateway 基本機能無料、Workers Free 全体でログ 10 万件。AI は 1 万 Neurons/日 | 推論不要の構成を維持。将来はログ本文の抑止、送信許可、モデル別消費・外部料金の確認後のみ。Gateway で推論料金が消えるとは見込まない |
| [Email Service](https://developers.cloudflare.com/email-service/) | Routing は Free 利用可。Sending は Beta、Free は本人アカウントの検証済み宛先のみ | まず UI 通知。必要ならドメイン・MX 影響を確認し、受信振分けと本人宛通知を分離。本文にタスク情報を含めず、返信で承認しない |

## 配送と運用

- ADR-003/004/007/013 を維持。GitHub Actions は秘密なしの CI のみ。既存の自動デプロイ無効を保つ。[Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) は本人の承認後、保護 main の候補版だけを作る。[Free](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) は月 3,000 分、同時 1 件、20 分/回。[手順](cloudflare-delivery.md)で preview 無効と専用資格情報を確認。PR には渡さない。
- [Versions](https://developers.cloudflare.com/workers/versions-and-deployments/) の候補 SHA・Build ID・版 ID、D1 互換性、現行の通信割合を確認し、本人が手動昇格。昇格後の版に対応する承認済み manifest だけを Cloudflare 側で CAS 適用する仕組みは未実装。コード、データ、権限の復旧は別々に扱う。
- [cf と Wrangler の併用](https://developers.cloudflare.com/cf/wrangler/)に従う。アカウント管理には cf を検討し、対象アカウントを明示する。既存の dev、D1、dry-run、候補アップロードは lockfile の Wrangler を維持。[移行](https://developers.cloudflare.com/cf/wrangler/migrate/)は別 PR で生成設定、ローカルとリモートの既定値、Secrets、候補版の挙動を比較してから判断。端末認証は[所有者手順](access-owner.md)を参照。
- 変更提案ごとに公式仕様 URL、料金 URL、確認日、製品段階、対象プラン、実測結果を記録する。資料が食い違う時は本番を停止したまま再確認。Free 枠の 60% で警告、80% で非必須処理を抑える案は未実装。監査・失効経路を先に確保する。
