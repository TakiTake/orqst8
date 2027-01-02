# Cloud Shell と iPhone で試す手動 Worker Previews

#17 から専用の 2 台目の試験 DB に進む場合は [Agent 再試験](agent-retry.md) を使用する。
ログイン後に白い場合は [Owner Preview 診断](owner-preview-probe.md) を参照。
#14 の登録処理を使う独立した試験。**#14 の本番 migration・昇格・登録は不要**。既存 Worker、本番 D1、本番 Access、OIDC、machine_grants、Preview Builds の設定をすべて維持する。Cloudflare の操作は本人だけが行う。実データや AI 接続は使用しない。

## 0. ローカル確認と前提

#14 → この PR の順でレビューする。未マージでもこの PR の head だけで試せる。新しい作業ディレクトリで Node 24/26 と npm 11.19.1 を使用。GitHub でレビューした head と CI 成功を確認する。以後、試験終了まで変更・再ビルドを止める。

```sh
git clone --branch feat/agent-window https://github.com/TakiTake/orqst8.git orqst8-trial
cd orqst8-trial
git rev-parse HEAD
npm ci --include=dev
npm run demo:agent
npm test
node tests/preview-config.mjs
w=./node_modules/.bin/wrangler
"$w" --version
```

固定版 Wrangler 4.177.0 の [手動 preview](https://developers.cloudflare.com/workers/previews/get-started/) を使う。preview は open beta で dry-run フラグがない。上記まではリモート操作なし。以後は本人承認後のみ。専用 Free アカウントの選択を確認し、必要時だけ `"$w" login --device --browser=false`。別の課金や枠追加はしない。[Previews](https://developers.cloudflare.com/workers/previews/) は Free で Worker あたり 100、各 Preview は 100 deployments。最古の自動削除が発生しない空の専用親を使う。[Workers CPU](https://developers.cloudflare.com/workers/platform/limits/) 10 ms と [D1 制限](https://developers.cloudflare.com/d1/platform/limits/) は実環境で未測定。余裕がなければ中止。

## 1. まず空の親と拒否専用 Preview を作る

Workers & Pages で下記 2 名が未使用であることを確認する。既存なら中止。親への通常 deploy、versions upload、Git 接続は行わない。Preview は既定で公開されるため、最初は DB・設定・画面を持たず常に 403 を返す closed.js だけを送る。**これも本人による Cloudflare 書き込み**。

```sh
"$w" preview --config infra/sandbox/closed.json --worker-name orqst8-sandbox --name trial --ignore-base-config
"$w" preview --config infra/sandbox/closed.json --worker-name orqst8-sandbox-agent --name trial --ignore-base-config
```

親の production route は閉じ、カスタムドメイン、Version URL、自動 Builds、ログ収集を有効にしない。返された Preview URL がそれぞれ以下に一致すること。Unique Deployment URL は使わない。

- Owner は `https://trial-orqst8-sandbox.<label>.workers.dev`
- CLI は `https://trial-orqst8-sandbox-agent.<label>.workers.dev`

## 2. 2 つの独立した Access アプリを固定する

[Worker 単位の保護](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) を使う。iPhone では Workers & Pages → 対象の親 → Access → Protect this Worker behind Access → All traffic。各 Worker で別々に設定し、必要なら Zero Trust → Access controls → Applications で個別に編集。全 Worker 対象の設定は変更しない。

1. Owner 用は本人の完全一致メールだけを Allow。本人限定のログイン方法・MFA を必須にする。ほかの Allow、Bypass、Service Auth を付けない。署名済み [Access アプリ JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/) の email と非空 sub を確認する一段の試験専用認証。本番 OIDC の再現試験はしない。
2. Zero Trust → Access controls → Service credentials → Service Tokens でこの試験専用の [Service Token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) を最短の適切な期限で作る。Client ID と一回表示の Secret は本人のパスワード管理に保存。CLI 用アプリは Service Auth だけで、このトークン 1 個を指定。Any valid token、タグ全体、Allow、Bypass は禁止。strict service token authentication を確認できなければ停止。組織設定を変更しない。
3. それぞれの Application Audience (AUD) Tag とチーム名を本人の手元で確認。別々の AUD が必須。匿名環境で両 Preview と各 Unique URL の拒否を確認。Owner は本人の Access 認証後に限り拒否用 Worker まで到達する。単なる Worker の 403 を Access 保護の証明には使わない。アプリの対象・ポリシーと Access 側の判定を確認できなければ中止。

## 3. 空の専用 D1 と設定生成

`orqst8-sandbox-trial` が未使用の場合に限り新規作成する。既存 DB の転用は禁止。既存データを変更しないため本番のバックアップや初期化は行わない。

```sh
"$w" d1 create orqst8-sandbox-trial
npm run sandbox:setup
```

作成時に設定ファイルの自動変更を提案されたら断る。非表示入力は順番にレビュー済み 40 桁 SHA、workers.dev のアカウント label のみ、チーム名のみ、新 DB UUID、**比較専用**の既知の本番 DB UUID、Owner AUD、Agent AUD、試験用 Client ID、Access が返す本人のメール。Secret はここで入力しない。本番 UUID は同一 DB 拒否にのみ使い出力しない。値をチャット・Git・スクリーンショットに入れない。生成先は Git 除外の .sandbox。再利用や上書きは拒否する。

[設定](https://developers.cloudflare.com/workers/previews/configuration/)と [D1 分離](https://developers.cloudflare.com/workers/previews/resources/#d1-migrations) に従い、owner.json と agent.json の previews.d1_databases および database.json の d1_databases が同じ**新規 DB のみ**を指すことを本人が確認。入力した ID の正確性を自動で照会しない。手元の比較値不明、DB 名・ID 不一致、他の binding、既存データがあれば中止。Service Binding は別 Worker の Preview に届かないため使わない。

```sh
db=orqst8-sandbox-trial
cfg=.sandbox/database.json
"$w" d1 time-travel info "$db" --config "$cfg"
"$w" d1 migrations list "$db" --remote --config "$cfg"
```

[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) の bookmark を非公開で記録。空の DB で 0001〜0004 のみ未適用と確認してから実行。0004 は試験専用で本番 migrations に含めない。

```sh
"$w" d1 migrations apply "$db" --remote --config "$cfg"
"$w" d1 execute "$db" --remote --config "$cfg" --command "INSERT INTO runtime_config VALUES(1,'bootstrap',1)"
"$w" d1 execute "$db" --remote --config "$cfg" --command "SELECT revision,paused FROM runtime_config"
```

bootstrap、paused=1 の 1 行を確認する。INSERT は新 DB で一度だけ。

## 4. 本人が承認した Preview だけに送る

git status が空で HEAD が承認 SHA と一致し、両 Access ポリシーが有効なことを再確認。下記は実際の Preview 更新。親の production 用設定には DB・変数・snapshot を渡さない。Preview 以外のホストはコードでも拒否する。

```sh
git status --short
git rev-parse HEAD
"$w" preview --config .sandbox/owner.json --name trial --ignore-base-config
"$w" preview --config .sandbox/agent.json --name trial --ignore-base-config
```

出力 URL、DB、匿名拒否と Unique URL 拒否を再確認。想定外の URL、設定欠落、認証失敗、リソース不足で停止。Owner の JWT も発行後 600 秒を超えると拒否されるので、試験前に新しいプライベートウィンドウで本人認証する。

## 5. iPhone で 1 件だけ往復

1. Owner Preview の Sandbox 画面で plan の SHA と contentHash を GitHub の head と demo.snapshot.json に照合。create、bootstrap、停止中を確認。承認 SHA を入力し「停止のまま登録」。registered を確認。
2. **試験期間だけの再開に本人が同意した場合のみ**「再開」→「作成」→「停止・失効」。合成タスク ORQ-DEMO-1 が queued、担当 demo-cli、version 1 であることを確認。
3. 「この1件を10分間許可」→「再開」。Cloud Shell の同じディレクトリで次を実行する。

```sh
npm run sandbox:agent
```

非表示入力はアカウント label、試験専用 Client ID、試験専用 Client Secret の順。常時ポーリングなし。5 回の POST で inbox → claim → start → message → submit が OK になる。Cookie・Authorization を送らず、リダイレクトを追わない。失敗時に生レスポンスやヘッダーを共有しない。応答不明時は画面を更新し、同じ許可期間内だけ同一操作を再送できる。

4. 「更新」でメッセージと成果 ORQ-DEMO-1 OK、review・version 4 を確認し「成果を承認」。succeeded・version 5 を確認後、直ちに「停止・失効」。paused=1 と revoked=1 を確認する。期限切れも Agent を拒否するが pause 操作は別途必要。

## 6. 中止・削除

画面が使えない場合も、対象が専用 DB と再確認できたら以下で停止する。停止トリガーが既存許可を永久失効させる。DB 照合不能時はまず試験用 Service Token を削除する。

```sh
"$w" d1 execute "$db" --remote --config "$cfg" --command "UPDATE runtime_config SET paused=1 WHERE singleton=1"
"$w" d1 execute "$db" --remote --config "$cfg" --command "SELECT paused,revoked FROM runtime_config LEFT JOIN agent_window USING(singleton)"
```

試験用 Service Token を失効・削除。Access 保護を残したまま両 Preview を削除する。

```sh
"$w" preview delete --config .sandbox/agent.json --name trial
"$w" preview delete --config .sandbox/owner.json --name trial
```

全 URL の消滅を確認後、本人が今回の専用親と専用 Access アプリだけを削除。試験 DB の名前・ID と破棄承認を再確認し `"$w" d1 delete "$db" --config "$cfg"`。手元の試験用設定・資格情報も破棄する。失効前のバックアップを復元して再利用しない。再試験は新 DB・新トークンで開始する。

## 実環境での確認事項

- ctx.access が存在する場合は aud の一致が必要。常に [公式 JWKS](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) の RS256 署名、issuer、単一 AUD、type=app、発行時刻・期限が必須。Agent は空 sub と common_name の Client ID を照合する。Service Binding の内部ヘッダーは信用しない。実テナントで claims、ctx、Cookie 挙動が合わない場合は停止し、検証を外さない。
- D1 の [batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) で許可・停止・revision・対象・権限・期限とリクエスト数を確認し、固定の version・lease 条件で更新する。既存の監査・冪等レシートを使用。許可は一回、最長 600 秒、認可済み 24 リクエストまで。失効前に確定した操作は巻き戻さない。
- リクエスト本文は 999 バイトまで。枠は無効リクエストによる CPU 消費や Access 側の記録を防がない。異常時は即停止。実製品連携、任意タスク、MCP、外部 OAuth、本番機械通信は対象外。
