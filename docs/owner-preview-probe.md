# #15 Owner Preview がログイン後に白い場合

#16 で NO_CONTEXT が出た場合は [署名検証と再ピン](sandbox-jwt.md) に進む。
既存の Cloud Shell 作業ディレクトリで実施する。対象は **orqst8-sandbox の trial だけ**。#15 の checkout・.sandbox/owner.json・専用 D1 の bootstrap / paused=1 を維持する。setup、migration、INSERT、GitOps 登録、再開、grant 発行を繰り返さない。Agent と本番には触れない。ログ有効化や Cookie のコピーも不要。

## 1. まず変更せずに確認

- Workers & Pages → orqst8-sandbox → 上部パンくずの環境選択で **trial** に切り替え、最新の Preview と通常の親を区別する（このアカウントでの UI 観測）。親の workers.dev は OFF、Preview のみ ON。親が closed.js なら空 403 が正常。親や Unique Deployment URL を開かず、[Preview URL](https://developers.cloudflare.com/workers/previews/) の trial のルートをクエリなしで使う。
- 匿名のプライベートウィンドウで Access の認証要求を確認。Zero Trust の既存 Access 認証ログで、同じ時刻、同じ Owner アプリの Allow / Deny を確認する。Deny、意図しないアプリ、匿名表示、本人以外の許可なら試験中止。今あるアプリと本人限定ポリシーを維持する。Allow だけでは対象 Worker の起動や JWT 検証の成功を証明できない。
- プライベートウィンドウをすべて閉じ、開き直し、本人認証直後に再確認。#15 では有効期限内でも JWT 発行後 600 秒を超えると拒否する。画面が表示されれば診断版は不要。
- [公式手順](https://developers.cloudflare.com/workers/previews/get-started/)では親の通常 deploy は不要。今回の環境では両親の enabled=false、previews_enabled=true でも trial と Unique 計 4 URL が匿名 404 だった。Owner 親だけに DB・Secret なしの常時 403 の closed.js を workers_dev=false、preview_urls=true で通常 deploy した直後、Owner trial は匿名 302 と Access 画面に変わった。因果関係と Agent 側の結果は未確認。既に 302 なら親を再 deploy しない。404 のままなら認証診断の前にルーティングを確認する。

## 2. #15 のまま診断ファイルだけを取得

この診断 PR の **レビュー済み head SHA** を GitHub で確認する。#15 の SHA とは別。下の入力待ちでその 40 桁を貼る。診断ファイルは Git 除外ディレクトリに一度だけ展開する。途中で停止したら後続ブロックを実行しない。

```bash
(
 set -eo pipefail
 test "$(git rev-parse HEAD)" = 0f0ae1e9291b426d718f59205e2478ffbc4f2b3a
 test -z "$(git status --porcelain)"
 test -f .sandbox/owner.json
 read -rp 'Reviewed probe PR head SHA: ' pin
 [[ "$pin" =~ ^[0-9a-f]{40}$ ]]
 git fetch origin refs/heads/fix/preview-owner-probe
 test "$(git rev-parse FETCH_HEAD)" = "$pin"
 mkdir -m 700 .sandbox/probe
 git archive "$pin" apps/owner-probe | tar -x -C .sandbox/probe --strip-components=2
 node .sandbox/probe/tool.mjs check
)
```

PIN_OK が条件。既存の手動修正済み preview_urls=true、workers_dev=false、Owner の設定構造、snapshot と元 SHA、Wrangler 4.177.0 を照合する。設定を緩めたり作業ツリーをリセットしたりしない。失敗時はここで止める。

### 任意の読み取り確認（本人のみ）

既に API で確認済みなら省略。本人が正しい専用アカウントの CLOUDFLARE_ACCOUNT_ID を設定済みで Wrangler OAuth ログイン中の場合だけ以下を実行。

```bash
node .sandbox/probe/tool.mjs inspect
```

[Wrangler auth token --json](https://developers.cloudflare.com/workers/wrangler/commands/general/#auth-token) を単体で実行すると認証情報が表示されるため禁止。スクリプトは SDK 相当の [Owner 親 subdomain GET](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/subdomain/methods/get/) のためだけに内部で呼び、OAuth のみ受け付ける。Wrangler が期限切れ OAuth を自動更新する場合がある。API への書き込みなし。PARENT_OFF_PREVIEWS_ON は親と Preview のフラグだけを示す。CHECK_DOMAINS や STOP なら中止。API 応答、トークン、識別子を貼らない。

## 3. 診断が必要な場合だけ Owner trial を一時置換

本人の明示承認後、[Worker 単位 All traffic](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) が Owner のみに限定され、ほかの更新がなく、既存の Owner trial が停止中であることを再確認。以下は実際の Preview 更新。専用 DB を読み書きしない。診断用設定は [Base を無視](https://developers.cloudflare.com/workers/previews/configuration/) し、HOST、TEAM、AUD、メールハッシュ、期限だけを使用。生成後 15 分で診断停止。**自動復帰はしない**。

```bash
(
 set -e
 node .sandbox/probe/tool.mjs prepare
 WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false ./node_modules/.bin/wrangler preview --config .sandbox/probe/probe.json --name trial --ignore-base-config >/dev/null 2>&1
 echo PROBE_UPLOADED
)
```

PROBE_UPLOADED と Dashboard の trial 更新を確認。匿名で拒否されることを確認後、本人認証して **同じ trial のルート** を再読込。送信してよい情報は OWNER_PROBE に続く固定コードだけ。失敗時もアップロード済みの可能性があるため手順 4 へ。

| コード | 確認点 |
| --- | --- |
| 表示なし、空 403、404 | 親の closed.js、更新先、Access 拒否、経路、エラー画面置換など。空応答だけでは断定できない |
| HOST / REQUEST / CONFIG / CLOSED | 通常の trial、GET /、設定、生成後の期限 |
| NO_CONTEXT_OR_JWT / NO_CONTEXT / NO_JWT | 両方なし、旧 #16 で ctx.access なし、署名ヘッダーなし。直接呼出しか確認 |
| CONTEXT_AUD / JWT_AUD | Owner アプリの AUD と設定の不一致、または単一 AUD でない |
| FORMAT / SIGNATURE / KEYS_OR_VERIFY | JWT 形式、RS256 署名、[公式 JWKS](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) 取得・鍵選択など。チーム違いでも鍵検証が先に失敗し得る |
| ISSUER / AGE / EXPIRED / TIME | 署名確認後の発行元、発行後 600 秒超、期限切れ、その他の時刻条件 |
| CLAIMS / IDENTITY / EMAIL_PIN | 必須 claim、本人用 app・sub・email、完全一致メールの SHA-256。大小文字を自動補正しない |
| VERIFIED または VERIFIED_JWT_NO_CONTEXT | この要求の本人認証だけ成功。元の DB binding、アプリや登録の動作は検証していない |

## 4. 結果にかかわらず #15 へ復帰

同じディレクトリで元設定を再検査し、そのまま Owner trial に戻す。元の Preview への D1 binding が戻る。データ操作はしない。

```bash
(
 set -e
 node .sandbox/probe/tool.mjs check
 WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false ./node_modules/.bin/wrangler preview --config .sandbox/owner.json --name trial --ignore-base-config >/dev/null 2>&1
 echo OWNER_RESTORED
)
```

OWNER_RESTORED と最新の trial、Access 保護、匿名拒否、診断表示の消失を確認。未確認なら Access を維持し試験停止。診断版の履歴 URL は HOST で拒否する。白画面が続く場合も本人確認を外さない。後片付けは [既存試験手順](sandbox-preview.md) に従う。
