# 個人用ダッシュボードの初回ログイン

**今は 1 だけ。** 所有者が操作する。既存の専用 Free アカウント、Worker `orqst8`、D1 `orqst8-production` を使う。移行・bootstrap INSERT は完了済み。所有者は同じ SaaS client の独立した 2 回の検証で署名・nonce・claims を確認し同じ sub を取得済み。再登録は不要。実 Worker での二層認証は未検証。

## 1　非公開のまま入口を固める

1. iPhone で [Dashboard](https://dash.cloudflare.com/) → 専用アカウント → Workers & Pages → **orqst8**。Settings → Domains & Routes で workers.dev、Version URLs（旧 Preview URLs）、他のルートを無効にする。独立 Preview、他 Worker からの接続、Cron 等の入口もないことを確認。自動デプロイ・Preview Builds はオフ。既存利用者、別の用途、想定外のバインドがあれば中止。現在の deployment と復旧可能な版 ID を本人だけで控える。
2. **外側**は [この Worker の Access タブ](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#protect-one-worker) → Protect this Worker behind Access → **All traffic**。専用ポリシーで Include = Emails に本人の完全一致 1 件、Require = Cloudflare Account Member で専用アカウントを指定。[Cloudflare IdP](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/) のみ、Restrict to account members、本人の MFA と強制条件を確認。Apply Access 後 Zero Trust → Access controls → Applications で当該アプリの [ポリシー](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) を再確認。必要ならここで詳細を絞る。OTP、他の Allow、Bypass、Service Auth、全アカウント・全 Worker 設定は禁止。ホスト・パス指定の別アプリが優先されるため重複も不可。閉じたまま設定できない、本人以外に許可、MFA の実効性不明なら開けない。Worker 単位では WebSocket 非対応。agent API と WS は対象外。
3. **内側**は別の既存 [SaaS OIDC](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/) `orqst8-owner`。同じ本人限定条件・PKCE・openid を保持。Redirect URLs は `https://orqst8.<専用サブドメイン>.workers.dev/auth/callback` のみ。以前の一時 redirect を外してから検証 Worker を削除・消滅確認。旧ターミナルとクリップボードを片付ける。保存した sub は共有しない。
4. [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) は趣味用途限定。別アカウントのドメインは移さない。BIC による拒否を Access 成功と取り違えない。無料枠・ビルド分数不足、料金変更、証跡不足なら停止。

## 2　レビュー済み main で読み取り確認

この変更がレビュー・マージされ main の CI が成功した後だけ。PR #6 の一時 Worker、#7 の画面確認、#8 の設計ブランチは使わない。信頼できる GCP Cloud Shell のクリーンな専用作業コピーで、各行の失敗時は停止。録画、共有、デバッグ、プロキシ、.env、.dev.vars は不可。Node 24（CI）または検証済みの 26 を使う。

```bash
set +x
git status -sb
git switch main && git pull --ff-only origin main && git rev-parse HEAD
npm -v
if [ "$(npm -v)" = 11.19.1 ]; then npm ci --include=dev; else npx --yes npm@11.19.1 ci --include=dev; fi
export WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false
npx wrangler whoami
read -rp 'Dedicated account ID: ' CLOUDFLARE_ACCOUNT_ID
read -rp 'Verified production DB UUID: ' ORQ_D1_ID
export CLOUDFLARE_ACCOUNT_ID ORQ_D1_ID
npm run check:cloudflare
cfg=wrangler.production.jsonc
npx wrangler d1 info orqst8-production --config "$cfg"
npx wrangler d1 migrations list orqst8-production --remote --config "$cfg"
npx wrangler d1 execute orqst8-production --remote --config "$cfg" --command 'SELECT singleton,revision,paused,(SELECT count(*) FROM machine_grants) AS grants_count,(SELECT count(*) FROM projects) AS projects_count,(SELECT count(*) FROM tasks) AS tasks_count,(SELECT count(*) FROM owner_sessions) AS sessions_count FROM runtime_config'
```

必要時だけ [ログイン](https://developers.cloudflare.com/workers/wrangler/commands/general/) に `npx wrangler login --device --browser=false` を使う。D1 Dashboard の名前と UUID に一致、[未適用なし](https://developers.cloudflare.com/d1/reference/migrations/)、1 行のみで 1 / bootstrap / 1 / 0 / 0 / 0 / 0 が条件。違えば修復せず中止。再初期化、実データ投入、再開は禁止。

## 3　Cloudflare だけで未公開の候補 A を作る

[GitHub 接続・最小権限](cloudflare-delivery.md) と [Builds 設定](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) を確認。既存接続優先。新規なら Settings → Build → Connect で GitHub App は TakiTake/orqst8 のみ。レビューと CI 必須の main に限定し GitHub Actions は CI のみ。専用 build token の権限を確認。PR・Preview・他ブランチ・自動起動を無効にできない、接続時に既定 deploy が走る、未レビューコードが鍵を使える場合は保存前に停止。

- Root `/`、Production branch `main`、Build variables は `NODE_VERSION=24`、`SKIP_DEPENDENCY_INSTALL=1`、`ORQ_D1_ID` に確認済み UUID。実 Secret、sub、GitHub 側の本番資格情報は一切不要。
- Build command は `npm ci --include=dev && npm run typecheck && npm run build:cloudflare`。

### 自動依存インストールで EUSAGE が出た場合

1. [公式の対処](https://developers.cloudflare.com/workers/ci-cd/builds/troubleshoot/)に従い、ルートの package.json で `packageManager` を `npm@11.19.1` に固定している。Node 24.22.1 で [既定の npm 10.9.2](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/#package-manager-versions) は Vitest 5 等の不足を報告し、11.19.1 は同じ lockfile で成功した。lockfile の削除・再生成、peer 検証の無効化、Build command を npm install に変更する操作は不要。
2. Settings → Build → **Build variables and secrets** で上記 3 変数を保存し、画面を開き直して production 側の値を確認。Worker 実行時の Variables and Secrets とは別。`SKIP_DEPENDENCY_INSTALL` は `1` または `true`。カスタムコマンド前に `Installing project dependencies: npm clean-install` が出る場合は自動インストールがまだ有効。検出バージョン、Root と変数の適用先を再確認する。
3. 修正がマージされた **新しい main の SHA と CI 成功** を確認。旧ビルドの Retry は避け、下記の初回コマンドを確認して main の一時 Hook から新規起動する。対象 SHA、npm 11.19.1、カスタムコマンドの成功を確認できなければ昇格しない。既済の D1・認証設定は繰り返さない。

### 候補の作成

- **初回のみ** Deploy command は次の一行。既存 OIDC_CONFIG があれば使わない。[required Secret が未登録だと upload は失敗する](https://developers.cloudflare.com/workers/configuration/secrets/) ため、明示的に認証不能な空オブジェクトを Secret として候補にだけ同梱する。実値は一切入れない。アプリは設定不備で 503。A は昇格禁止。

```sh
test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && printf '%s' '{"OIDC_CONFIG":"{}"}' > disabled-owner.json && ./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc --secrets-file disabled-owner.json
```

[手動起動](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/#start-a-production-build) は Settings → Builds → [Deploy Hooks](https://developers.cloudflare.com/workers/ci-cd/builds/deploy-hooks/) → main だけの一時 Hook。URL 自体が鍵。本人の Bash で以下を使い、起動後すぐ Hook を削除。自動起動を有効にしない。

```bash
( set +x
  IFS= read -rs -p 'One-use main hook URL: ' hook || exit 1
  [[ "$hook" =~ ^https://api\.cloudflare\.com/client/v4/workers/builds/deploy_hooks/[a-zA-Z0-9_-]+$ ]] || exit 1
  printf 'url = "%s"\n' "$hook" | curl -qfsS -o /dev/null -X POST --config -
)
```

Build の SHA が承認した main そのもの、出力版 ID = A、稼働版は変更なしを確認。即座に Deploy command を [通常の versions upload](cloudflare-delivery.md) に戻し、再実行しない。今後も昇格は別操作。[Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/) は本番 DB に届くので開かない。

## 4　排他を確認して Secret 付き候補 B を作る

[Wrangler 公式説明](https://developers.cloudflare.com/workers/configuration/secrets/) では `versions secret put` は新しい版だけを作る。[固定版 4.177.0 の公式実装](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.177.0/packages/wrangler/src/versions/secrets/index.ts) は **versions/latest** に PATCH する。稼働版の指定でも、A の ID を指定する API でもない。通常の `secret put` は即時反映なので禁止。

**排他が必須**。他の書き手、管理者、Hook、保留中・実行中の Build、API 自動化を止め、以降の版変更を本人だけに限定。Deployments と次の一覧で全体の最新版が A、production.ts・本番 assets・DB・ORQ_ENV が正しいことを確認。スクリプトの deployable 一覧照合だけでは競合を防げない。最新版・排他・版の由来を証明できなければ Secret を渡さず停止。

```bash
npm ls wrangler --depth=0
npx wrangler versions list --name orqst8 --config "$cfg"
python3 scripts/owner-secret.py
```

最後はオフライン形式検査のみ。非表示でサブドメインのラベルだけ、同一 client ID、Issuer（discovery URL ではない）、一致した sub、client secret の順。本人が discovery と issuer 配下の /authorization、/token、/jwks、予定 origin を照合する。ヘルパーは JSON をメモリで生成して本番パーサーで検査し、machineAudience を含めない。クリップボード同期禁止。非表示でなければ即中止。

**本人の投入承認後だけ** `python3 scripts/owner-secret.py --put`。A の ID、確認語 PUT、同じ設定値を入力。直前に最新版を再照合し Wrangler の標準入力へ渡す。エラー・切断時は再送せず版履歴を確認。意図しない版へ渡った疑いがあれば閉鎖を保ち旧秘密を失効。成功時の `Private version B ID` は本人だけで控える。旧版のヘルパーはこの ID を表示しなかった。`NEW_VERSION_METADATA_OK`（A/B の script etag 一致・両版の binding 確認・B が一覧の最新）と、管理画面で変更が Secret のみであること、旧版へのトラフィックが変わっていないことを確認する。

## 5　昇格と公開は別の承認

1. **本人が B を承認後**、Deployments → Deploy version で B を 100% に指定。CLI は `read -rp 'Approved B ID: ' version` の後 `npx wrangler versions deploy "${version}@100%" --name orqst8 --config "$cfg"`。まだ公開しない。版 ID、Access、DB を再照合。
2. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) は新規 Worker で既定有効。生成設定に加え実際の Logs、invocation logs、traces、Tail、Logpush、診断ツールを確認。クエリ、Cookie、Authorization、秘密の収集を止める。認可コードは callback のクエリを通る。Access 側も含め記録抑止、レート制限、本人以外の拒否、失効手段を確認できなければ公開不可。プラットフォーム側の完全な非記録は仮定しない。
3. **公開の別承認後のみ** Settings → Domains & Routes で対象の workers.dev だけ有効化。Version URLs は無効のまま。設定の `workers_dev:false` は閉鎖時の安全な既定。これは意図的な手動差分。[版操作とトリガーは別](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)。通常の deploy や triggers deploy は使わず、今後も毎回実際のルートを照合する。自動再公開禁止。
4. まず別の未認証ブラウザで /、/auth/callback（クエリなし）、/api/commands を確認。Access の認証要求または拒否だけでアプリ画面・データが出ないこと。別アカウントも拒否されること。次に本人の新規プライベートセッションで外側の Allow → 内側のログイン画面（データなし）→「オーナーとしてログイン」→ bootstrap と「再開」ボタン表示を確認。**再開は押さない**。二層のイベントを区別し、ログアウト後再読込で内側ログインに戻ることを確認。外側のセッションは別。アプリ側は最長 15 分。D1 に認証用の一時書き込みは発生する。手順 2 の SELECT で停止維持を再確認。
5. 異常・想定外の許可なら即 workers.dev を無効化し、Access は外さない。Builds 停止、アクセス拒否と版を確認。必要なら閉鎖したまま記録済みの安全な旧版に手動で戻す。A や失効済み秘密の版には戻さない。DB は戻らない。侵害時のみ本人が[失効手順](cloudflare-first-release.md#6-停止失効復旧)を実施。秘密・URL・ヘッダー・ログ全文は共有しない。

## 6　初回にルートと /auth/diagnostic が両方 503 のとき

**workers.dev を閉じ、Access は維持。** 自動ビルド、手動更新、ログ収集を止め、手順 3 の空設定 upload や手順 4 の再投入は行わない。D1 の再初期化も不要。旧コードで両方が JSON の `unavailable` なら、ASSETS を呼ばない /auth/* にも共通する設定解析の例外が有力。ORQ_ENV・DB の欠落は空の 503、origin の不一致は 403。Secret の名前は空設定 A にも存在する。

### 公開不要の読み取り確認

レビューしたこの版の作業コピーで手順 2 の専用アカウントと D1 UUID を同じ端末に export し、生成済み設定と固定 Wrangler を使用。下記は新しい Worker 版を作らない。診断用 PR のデプロイも不要。

```bash
set +x
npm ls wrangler --depth=0
python3 scripts/owner-secret.py --inspect
```

入力は **Secret 変更で作られた版 B の ID** だけ。Deployment ID や現在表示中の版を推測で入れない。以前の控えがなければ `?`。Deployments の時刻・作者・変更履歴を、承認した A の build SHA と Secret 変更時刻に照らし、B を独立に確認できなければ停止。共有は固定コードのみ。CLI の生出力、認証情報、URL、設定値を共有しない。

| 結果 | 判断 |
|---|---|
| ACCOUNT_ID / DB_ID | export 漏れや形式を修正し、読み取り確認だけ再実行。 |
| TRAFFIC / ACTIVE_MISMATCH | 単一の B 100% を確認できない。B の由来・binding・排他を確認できれば、本人承認後に既存 B の手動昇格だけを検討。 |
| BINDING_* / DB_MISMATCH / ENV_OR_EXTRA_BINDINGS | 版ごとの DB・ASSETS・ORQ_ENV・OIDC_CONFIG の型や対象を確認できない。設定の欠落と API 表示の差異を切り分ける。 |
| LATEST_DIFFERS / LABEL_UNCONFIRMED / VERSION_UNCONFIRMED | 最新の deployable 版、既定の Secret 更新メッセージ、B の控えのいずれかが未確認。最新版を自動採用しない。 |
| ACTIVE_MATCH / ACTIVE_BINDINGS_OK | 指定した版の稼働や binding の存在だけを示す。Secret の中身やログイン成功の証明にはならない。 |

[deployments status](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deployments-status) の versions[].version_id を [versions view](https://developers.cloudflare.com/workers/wrangler/commands/workers/#versions-view) で参照し、[resources.bindings](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/versions/methods/get/) の secret_text 等を端末内だけで照合する。既定メッセージは変更可能で証明には使えない。[固定版の put](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.177.0/packages/wrangler/src/versions/secrets/put.ts) は非対話 stdin の末尾空白を取り除き文字列を送る。ヘルパーは JSON を一度だけ生成し、シェル引用符を加えない。[Secret の継承](https://developers.cloudflare.com/workers/configuration/secrets/) では省略した既存 Secret が残り得る。空設定を明示的に同梱すると再び無効になる。

### 版が正しくても原因不明なら

既存版に新しい診断コードは出ない。必要なら別途レビュー・本人承認・由来確認を経て、明示的な空設定を付けずに通常の候補を作成する。継承元が不明なら進めない。手順 5 の承認・保護条件を満たす場合に限り、外側 Access 内でクエリなしの GET /auth/diagnostic を確認後、再閉鎖する。設定が正常なら 404 のまま。設定異常は 503 のまま、`config_missing`（欠落・空文字・型）、`config_json`（解析不能）、`config_empty`（空オブジェクト）、`config_shape`（必須項目等が不正）だけを区別する。通常画面には詳細を出さない。

設定不備を特定し、正しい既存 B がなく、対象コード・binding・最新の承認版と排他を証明できた場合のみ、本人の再承認後に手順 4 で新しい B を作る。不明のまま再送・昇格・再公開しない。
