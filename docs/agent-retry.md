# #17 から Agent trial を再試験する

#18 登録後の未使用許可の再発行は [cf 専用手順](sandbox-reissue.md) を参照。
iPad の Cloud Shell 用。各ブロックを丸ごと貼る。確認できない箇所があれば停止する。#17 のディレクトリ、停止・失効済み旧 DB、親 Worker、本番、Access、Preview Builds は変更しない。新しい専用 DB **orqst8-sandbox-trial-2** は migration 済み、bootstrap / paused=1、登録前・許可前が前提。setup、migration、INSERT は繰り返さない。

## 1. Cloudflare に接続せず、設定を別ディレクトリにコピー

この PR のレビュー済み head で CI 成功を確認し、40 桁の SHA を入力する。本番 UUID は本人の保存先から比較専用に非表示入力する。実際の ID は Git やチャットに書かない。再入力が不要になるよう、比較値はこの Cloud Shell の非 export 変数だけに保持する。

```bash
set +x
read -rp 'Reviewed Agent PR SHA: ' trial_pin
read -rsp 'Production D1 UUID for exclusion only: ' exclude_db
echo
(
 set -eu
 cd "$HOME/orq-jwt-trial"
 old=$PWD
 test "$(git rev-parse HEAD)" = 0a2e840be14474d2cac8aa4f390ad24a5272c082
 [[ "$trial_pin" =~ ^[0-9a-f]{40}$ ]]
 git fetch origin refs/heads/fix/agent-assertion
 test "$(git rev-parse FETCH_HEAD)" = "$trial_pin"
 git worktree add --detach "$HOME/orq-agent-trial" "$trial_pin"
 cd "$HOME/orq-agent-trial"
 npm ci --include=dev
 PRODUCTION_DB_COMPARE_ONLY="$exclude_db" node scripts/retry-preview.mjs prepare "$old" "$trial_pin"
)
```

RETRY_PIN_OK と入力 SHA が必要。#17 の .sandbox/before から元のピンと binding を再構成し、retry-owner.json・retry-agent.json・retry-db.json の専用 DB 名と ID の一致、旧 DB と比較用本番 ID の除外を検査する。新しい .sandbox/owner.json は ORQ_DESIRED の SHA のみ変更し、agent.json はそのままコピーする。DB 設定と migration は元ディレクトリだけで管理する。元のファイルが復帰用バックアップになる。実 DB と比較値の正しさは本人の手元で照合する。

## 2. 本人承認後、両 trial だけを更新

Workers & Pages の各親のパンくずから trial を選択。Owner は本人限定、Agent は試験用 Service Token 1 件の Service Auth のみ。Strict service token authentication 有効、Allow や Bypass なし、親の通常公開 OFF、Preview ON を再確認する。外側 Access は外さない。次のブロックは実際の Preview 更新。

```bash
(
 set -eu
 cd "$HOME/orq-agent-trial"
 PRODUCTION_DB_COMPARE_ONLY="$exclude_db" node scripts/retry-preview.mjs check "$HOME/orq-jwt-trial" "$trial_pin"
 export WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false
 for role in owner agent; do
   ./node_modules/.bin/wrangler preview --config ".sandbox/$role.json" --name trial --ignore-base-config >/dev/null 2>&1
   echo "$role UPDATED"
 done
)
```

両方の UPDATED と Dashboard の最新 trial、専用 DB だけの binding を確認。Owner の匿名拒否と本人ログイン後の SHA、contentHash、create、bootstrap、paused=1 を確認する。**まだ登録・再開・許可を押さない**。

## 3. DB 操作なしの事前検査

```bash
(
 set -eu
 cd "$HOME/orq-agent-trial"
 PRODUCTION_DB_COMPARE_ONLY="$exclude_db" node scripts/retry-preview.mjs check "$HOME/orq-jwt-trial" "$trial_pin"
 npm run sandbox:preflight
)
```

非表示入力は workers.dev のアカウント label、試験専用 Client ID、試験専用 Client Secret。匿名と認証付きで同じ不正な本文を POST /inbox に送る。署名検証後、余分なフィールドの検査で D1 の最初の呼び出しより前に終了する。リダイレクトは追わない。

1. ANONYMOUS_403_NON_JSON が必要。匿名が通る、JSON が返る、302 や 404 なら停止。
2. SERVICE_400_JSON が必要。403 JSON は Worker が拒否した可能性がある。停止し、生レスポンスやヘッダーを共有しない。
3. Zero Trust → Insights → Logs → Access の既存ログで、時刻、Agent 専用アプリ、対象 Service Token、Service Auth 許可判定を照合。匿名が許可されていないことも確認する。匿名の拒否ログが出ない場合も HTTP 結果と対象ポリシーを確認。許可の裏付けが取れない場合は停止。400 だけでは D1 grant や実際の権限は確認できない。

## 4. 一度だけの試験

本人が承認後、Owner trial で新 SHA を入力 → 停止のまま登録 → 再開 → 作成 → 停止・失効。queued / version 1 の ORQ-DEMO-1 が 1 件だけであることを確認してから「この1件を10分間許可」→ 再開。

```bash
(
 set -eu
 cd "$HOME/orq-agent-trial"
 PRODUCTION_DB_COMPARE_ONLY="$exclude_db" node scripts/retry-preview.mjs check "$HOME/orq-jwt-trial" "$trial_pin"
 npm run sandbox:agent
)
```

5 操作の OK、Owner 更新 → メッセージ・成果、review / version 4 → 承認 → succeeded / version 5 → 直ちに停止・失効。paused=1 と revoked=1 を確認する。失敗時も停止し、再発行はしない。画面が使えない場合は本人が **retry-db.json と新 DB の ID** を再確認して次を実行する。

```bash
(
 set -eu
 cd "$HOME/orq-jwt-trial"
 ./node_modules/.bin/wrangler d1 execute orqst8-sandbox-trial-2 --config .sandbox/retry-db.json --remote --command "UPDATE runtime_config SET paused=1 WHERE singleton=1"
 ./node_modules/.bin/wrangler d1 execute orqst8-sandbox-trial-2 --config .sandbox/retry-db.json --remote --command "SELECT paused,revoked FROM runtime_config LEFT JOIN agent_window USING(singleton)"
)
```

試験用 Service Token を失効・削除する。停止後の削除は本人が別途承認する。旧手順の旧 DB 名を使用しない。登録後は SHA を戻さない。

### 登録前だけの復帰

両 Preview を #17 の retry 設定に戻す場合のみ。旧 DB 用 owner.json / agent.json は使わない。#17 の Agent 認証拒否が再現し得る。

```bash
(
 set -eu
 cd "$HOME/orq-agent-trial"
 PRODUCTION_DB_COMPARE_ONLY="$exclude_db" node scripts/retry-preview.mjs check "$HOME/orq-jwt-trial" "$trial_pin"
 cd "$HOME/orq-jwt-trial"
 export WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false
 for role in owner agent; do
   ./node_modules/.bin/wrangler preview --config ".sandbox/retry-$role.json" --name trial --ignore-base-config >/dev/null 2>&1
   echo "$role RESTORED"
 done
)
```

作業終了時に `unset exclude_db trial_pin`。別のシェルで再開する場合は手順 1 の read だけ再実行する。

## 互換性の根拠

[RFC 7519 §4.1.3](https://www.rfc-editor.org/rfc/rfc7519#section-4.1.3) は単一の aud で文字列も認める。Agent は実測に合わせ、完全一致の文字列または 1 要素配列だけを許可する。Owner は従来の配列のみ。[公式 JWT 検証](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) に従い、認証には署名付き Cf-Access-Jwt-Assertion が常に必要。[Strict Service Auth](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/#strict-service-token-authentication) はクライアントからの Cookie を無視する。今回観測した Worker 側 Cookie の付与は一般仕様として仮定しない。CLI は Cookie を送らず、Worker は Cookie なし、または署名検証済み assertion と完全一致する CF_Authorization 1 個だけを許容する。
