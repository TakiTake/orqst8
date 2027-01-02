# 期限切れの未使用許可を再発行する（Cloud Shell・iPad）

対象は orqst8-sandbox と orqst8-sandbox-agent の trial、専用 D1 **orqst8-sandbox-trial-2** だけ。#18 の登録 SHA は `b91ae9c5b299392557631cddf274651c5fcddeae` のまま。**DB 作成、bootstrap INSERT、GitOps 再登録、既存許可の延長、旧 DB 復帰はしない**。手順の途中で STOP、想定外の状態、課金要求が出たら止める。設定、端末出力、トークンは共有しない。

## 1. 別作業ツリーで準備（Cloudflare 操作なし）

GitHub で今回の PR の head と CI 成功を確認。最初の入力は今回のコード SHA。次は本人の専用アカウント ID、最後は比較除外用の本番 D1 UUID。それぞれ手元の記録から入力する。元の 2 ディレクトリと .sandbox/before が必要。既存設定の上書きは拒否する。

```bash
set +x
read -rp 'Reviewed code SHA: ' code19
read -rsp 'Sandbox account ID: ' CLOUDFLARE_ACCOUNT_ID
echo
export CLOUDFLARE_ACCOUNT_ID
(
 set -eu
 cd "$HOME/orq-agent-trial"
 test "$(git rev-parse HEAD)" = b91ae9c5b299392557631cddf274651c5fcddeae
 [[ "$code19" =~ ^[0-9a-f]{40}$ ]]
 git fetch origin refs/heads/feat/sandbox-reissue
 test "$(git rev-parse FETCH_HEAD)" = "$code19"
 git worktree add --detach "$HOME/orq-window" "$code19"
 cd "$HOME/orq-window"
 npm ci --include=dev --no-audit
 npm ci --prefix scripts/sandbox-cf --ignore-scripts --no-audit --no-fund
 read -rsp 'Production D1 UUID for exclusion only: ' excluded
 echo
 PRODUCTION_DB_COMPARE_ONLY="$excluded" node scripts/sandbox-cf/window.mjs prepare "$code19"
 node scripts/sandbox-cf/window.mjs build "$code19"
)
```

COPY_OK と両方の PREVIEW_BUILD_OK を確認。#18 の検査を再利用して旧 DB と本番 ID を除外し、設定 2 件をバイト単位でコピーする。新しい .sandbox/window-migrations に 0001〜0005 を用意する。前の retry-db.json と migration ディレクトリに変更はない。

## 2. cf 認証と読み取り

[cf の認証](https://developers.cloudflare.com/cf/get-started/)は既存 Wrangler と別。初回だけこの試験専用の名前付きプロファイルを作成する。既に存在する場合は create の行を省き、必要時だけ `"$cf19" auth login --profile orq-trial --device --no-browser`。API トークンの環境変数が優先されない専用シェルで行う。

```bash
cd "$HOME/orq-window"
cf19="$PWD/scripts/sandbox-cf/node_modules/.bin/cf"
"$cf19" --version
"$cf19" auth create orq-trial --device --no-browser
```

1.4.0、正しい専用アカウントを本人が確認。以降は同じシェル。再接続時は手順 1 の SHA とアカウント入力・export だけをやり直し、再作成しない。

```bash
cd "$HOME/orq-window" && node scripts/sandbox-cf/window.mjs status "$code19"
```

paused / revoked / expired / requests / status / version の順。requests=0、queued、1 が条件。**期限切れと停止は別**。すでに paused=1 で revoked=1 または expired=1 なら次の停止操作は不要。まだ停止していない、または明示的に失効したい場合だけ本人が実行する。

```bash
cd "$HOME/orq-window" && node scripts/sandbox-cf/window.mjs pause "$code19"
```

続いて読み取り照合。外側 Access が各 trial に限定され、本人用アプリと Service Auth 以外を許可していないこと、両方の Previews Base に余分な設定、Secret、binding がないことを確認。旧画面を閉じ、並行操作を止める。

```bash
cd "$HOME/orq-window" && node scripts/sandbox-cf/window.mjs check "$code19"
```

LEGACY_READY が必要。これは **cf d1 raw の SELECT だけ**で #18 の revision・hash・主体・権限・停止・期限または失効・未使用・タスクと適用履歴を確認した状態。MIGRATED_READY の場合は既に 0005 が適用済みなので手順 3 を飛ばす。

## 3. 本人承認後、0005 だけを適用

以下は実 DB 変更。cf が確認なしに実行する場合がある。0005 だけが未適用であることを再確認し、Time Travel bookmark を .sandbox/before-*.json に保存してから適用する。

```bash
(
 set -eu
 cd "$HOME/orq-window"
 node scripts/sandbox-cf/window.mjs migrate "$code19"
 node scripts/sandbox-cf/window.mjs check "$code19"
)
```

MIGRATED_READY を確認する。旧 agent_window と audit を保存したまま旧認可用 view を廃止し、再開を妨げる旧トリガーを置換する。新規許可は trial_grants に追加し、trial_history で両世代を照会する。旧コードは利用不可になるので **適用後のダウングレードは禁止**。中断時は再度 check。LEGACY_READY の場合だけ原因確認後に再承認する。どちらでもない場合は停止を維持して前進修正する。失効前の DB を復元しない。

## 4. 本人承認後、両 trial を更新して事前検査

```bash
(
 set -eu
 cd "$HOME/orq-window"
 node scripts/sandbox-cf/window.mjs deploy-trials "$code19"
 npm run sandbox:preflight
)
```

両方の TRIAL_UPLOADED を確認。途中で失敗したら許可を発行せず、手順 2 の check から再確認する。両 trial の設定と匿名拒否を Dashboard で確認する。事前検査は既存のまま。専用 label、Client ID、Secret を非表示で入力。ANONYMOUS_403_NON_JSON と SERVICE_400_JSON、既存 Access ログの対象アプリとサービス許可判定が揃わなければ停止する。

## 5. 先に CLI を待機させ、最後に許可を発行

```bash
cd "$HOME/orq-window" && npm run sandbox:agent
```

1. アカウント label と専用 Client ID を入力し、**Client Secret の入力待ちで止める**。
2. 新しいプライベートウィンドウで Owner trial に本人ログイン。旧画面は使わない。登録 SHA が #18 のまま、paused=1、対象が ORQ-DEMO-1 / queued / version 1、以前の requests=0 を確認。再登録しない。
3. 「新しい許可を10分間発行」を一回押す。新しい番号・残り時間を確認し「再開」。発行と同じ秒の JWT も拒否するため、2 秒以上待ってから CLI に Secret を入力する。本人 JWT の期限も独立している。
4. CLI の 5 件の OK → Owner 更新 → 成果を確認 → 承認 → succeeded / version 5 → 直ちに「停止・失効」。画面操作できない場合は手順 2 の pause を実行。status で paused=1 と失効を確認し、試験用 Service Token を失効・削除する。
5. 発行の応答が不明なら再発行せず更新。途中失敗は停止を優先する。一度でも認可済み要求があれば再発行不可。未使用で時間切れなら停止後に状態を再確認し、同じ更新済み環境で事前検査と手順 5 だけを繰り返す。期限切れ行は revoked=0 でも expired=1 なら無効。履歴を削除しない。

## CLI の範囲

- [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) は同じ d1_migrations を使用する。cf はリモートが既定で UUID と --dir を使用。スクリプトはアカウントと orq-trial プロファイルを固定し、資格情報・DB 行・クエリ結果を出力しない。
- [cf projects](https://developers.cloudflare.com/cf/projects/) と [Preview deploy](https://developers.cloudflare.com/api/tooling/previews/deploy/) に従い、隔離した cloudflare.config.ts を生成。cf 1.4.0 の Preview ビルド用環境変数 CLOUDFLARE_PREVIEW_BUILD=true を使い、cf build が内部で既存の Wrangler 4.177.0 バンドラーに委譲する。通常ビルドは拒否する。--dry-run は引数確認だけなので Build Output の isPreview・accountId・Worker 名・D1・変数・公開設定を照合し、実操作は cf previews deploy --prebuilt --preview-name trial のみ。親の deploy と全体の cf migrate は行わない。
- 実際のプロファイル、無料枠、Base 継承、リモート応答と Preview URL は本人環境で確認する。グローバルインストール不要。既存の本番 CD に変更なし。
