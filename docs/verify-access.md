# Phase 1 — 所有者だけで Access OIDC を検証する

**既存の業務 Worker は非公開、D1 は paused のまま。** 移行、初期化、Secret 投入、Builds 変更、ドメイン移管はしない。以下は所有者がレビュー後に行う一時検証。公開するのはランダム名の独立した Worker 1 個のみ。公開自体を許可しない場合はローカル試験までで止める。

## 何を確認するか

[Cloudflare の Generic OIDC 手順](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)に従い、**既存の同一 SaaS OIDC client** を使う。報告された discovery は openid、code、authorization_code_with_pkce、RS256、public subject を示した。Basic と POST は非標準の token_endpoint_auth_methods にあり、code_challenge_methods_supported は省略されていた。これは一事例。実ログイン成功や PKCE の強制は証明しない。

1. [CLI](../scripts/verify-access.mjs) が issuer 配下の discovery と各 URL を照合。標準の認証方式フィールドがあれば優先し、なければ短いフィールドを確認。明示的な非対応は拒否。S256 の記載がなくても必ず S256 を送る。
2. [一時 Worker](../scripts/access-relay.mjs) は指定ホストの GET /auth/callback のみ処理。state のハッシュと期限を確認し、応答 URL を一時公開鍵で JWE にしてブラウザに返す。秘密鍵と PKCE verifier は CLI メモリだけに存在。Worker はトークン交換・ユーザー登録・セッション発行をせず、D1、KV、アプリの秘密も持たない。
3. 所有者が自分のブラウザから暗号文を CLI へ渡す。CLI は state と戻り先を再検証し、[本番コード](../apps/api-worker/src/production.ts)と同じ oauth4webapi で S256 + client_secret_basic を使用。POST 認証への切替なし。署名は固定の JWKS で RS256、issuer、単一 aud、azp、nonce、発行時刻、期限を検証する。成功時の標準出力は sub 一行だけ。本人の照合・固定は別工程。
4. これは Access がその組合せで認可コードを交換できるかの検証。誤った verifier を IdP が拒否するか、他人の拒否、再認証時の MFA 強制、鍵更新、失効、本番での動作は別途確認する。

[workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) は Browser Integrity Check の対象。通常のブラウザで使い、拒否されれば止める。[Custom Domain は同じアカウントのゾーンが必要](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/#add-a-custom-domain)。別アカウントのゾーンはそのままでよい。初期の趣味用途に限り workers.dev を候補とし、公開判断は別途行う。

## 前提と停止条件

- 信頼できる Cloud Shell に **同じ作業ディレクトリを開いたターミナル A・B** と、自分専用のブラウザを用意。レビュー済みの同一コミットを使う。Node 24.22 以降の 24 系を推奨。既存の秘密ファイル、シェル録画、デバッグ、外部プロキシによる URL 収集がないクリーンな環境を使う。
- Cloudflare IdP と MFA、Restrict to account members、Allow の Include に本人の完全一致メール 1 件、Require に専用アカウント所属を確認。他の Allow、Bypass、OTP、広い許可があれば停止。[ポリシーの組み合わせ](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
- 既存 client の PKCE と openid、秘密の安全な保管を確認。現在の Redirect URLs を本人の手元に記録。他の利用者や有効な公開アプリがあれば変更せず停止。Google 登録は不要。
- 認可コードは OAuth の仕様上、最初の HTTPS リクエストのクエリを通る。ページは履歴のクエリを置換するが、ブラウザや基盤側の記録消去は保証しない。[Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) と invocation logs は生成設定で無効。Tail、Logpush、診断拡張、画面共有、クリップボード同期等を使用しない。クエリ収集を除外できない場合は検証しない。認可 URL、アドレスバー、暗号文、コード、鍵、sub をチャットへ送らない。

## A — ローカル試験と準備

```bash
git status --short --branch
git rev-parse HEAD
node -v
npm ci --include=dev && npm test
```

差分や失敗があれば止める。以下では workers.dev の直前のラベルだけを入力する。issuer は Access アプリの Issuer から、client ID は Client ID から取得。Configuration endpoint の URL とは異なる。秘密は環境変数にしない。

```bash
set +x
read -r -p 'workers.dev account subdomain only: ' account_label
read -r -p 'Access issuer: ' ACCESS_ISSUER
read -r -p 'Access client ID: ' ACCESS_CLIENT
export ACCESS_ISSUER ACCESS_CLIENT
export ORQ_VERIFY_HOST="orqst8-verify-$(node -p 'crypto.randomBytes(8).toString("hex")').${account_label}.workers.dev"
npm run --silent verify:access -- --preflight
```

**デバッグ目的ならここで停止。Secret 不要。** 端末の非表示・入力形式を確認し、公開 discovery に GET するだけ。設定ファイル作成、ログイン、Cloudflare 変更なし。成功してもホストの所有、ポリシー、実際の認証は未確認。共有できるのは `Preflight OK` または `STOP ...` のコードと Node バージョンだけ。端末全体やログ、環境変数を送らない。

### 失敗時の切り分け

| 表示 | 本人の端末で確認すること |
|---|---|
| 無出力、DEPENDENCIES | リポジトリ直下でコミット、`node -v`、`npm ci --include=dev` を確認。新版は import.meta.main に依存しない。 |
| TTY_* | Cloud Shell の対話 Bash から実行。パイプ、リダイレクト、デバッグ、記録、独自 NODE_OPTIONS を使わない。強制終了や切断時は新しい端末を開く。 |
| EXPORT_*、ACCESS_*、ORQ_VERIFY_HOST_SHAPE | 同じ A で上記の read と export をやり直す。Issuer は `https://<team>.cloudflareaccess.com/cdn-cgi/access/sso/oidc/<client-id>`。末尾の / や /.well-known/openid-configuration は付けない。ホストはスキームなし。 |
| METADATA_NETWORK、*_HTTP_*、METADATA_JSON | 5 秒の通信期限、DNS、TLS、リダイレクト拒否、HTTP 状態を確認。証明書検証を外さない。 |
| METADATA_MISMATCH_*、CAPABILITY、BASIC、S256 | 同一アプリの issuer、各 endpoint、PKCE と認証方式を確認。非対応なら停止。 |
| SETUP_KEY、SETUP_WRITE、SETUP_EXISTS | 実行環境、書き込み権限、同名の前回設定を確認。上書きせず前回の片付け後に新しいランダム名で再開。 |
| READY_INPUT、*_EOF、*_TIMEOUT、FLOW_EXPIRED_OR_USED | READY は大文字のみ。入力中断・期限切れは再利用不可。 |
| RELAY_SHAPE | 復号前の形式エラー。CLI は最初の改行までを読むため、途中改行、部分コピー、空白、説明文の混入で起こり得る。Allow ログがあってもトークン交換はまだ。Secret は入力しない。 |
| その他の RELAY_* | 表示された一時ホスト、同じ試行の暗号文全体、state、戻り先を確認。Secret を入れず片付ける。 |
| SECRET_SHAPE、TOKEN_* | invalid_client は client と保管中の秘密、Basic 対応を確認。invalid_grant は期限・再利用・redirect・PKCE を確認。いずれも原因の確定ではない。 |
| JWKS_*、SIGNATURE_OR_JWKS、CLAIMS、NONCE、TIME | 鍵、署名、issuer、audience、nonce、時計を確認。検証を省略しない。 |

**万一 Secret が表示された、シェルに貼った、録画された場合** は即中止し漏えいとして扱う。本人が Access 側で該当アプリの利用を止め、旧秘密を失効・再発行し、旧値が無効と確認できるまで再開しない。失効方法が不明なら管理者へ相談。履歴・録画・クリップボードの残存も確認し、削除だけで済ませない。公開済みなら末尾の片付けも行う。

### 確認後に本人が検証を開始する場合のみ

**終了済みの旧試行の JWE は復元できない。** ページの暗号文はコールバックを包んだもので、検証済み ID トークンではない。秘密鍵・state・nonce・PKCE verifier は A のプロセス内だけにあり、設定 JSON からは復元できない。旧試行を片付け、新規ランダム名で一度開始する。

iPhone では以下の分割モードを推奨。A と B は同じ Linux VM・同じ専用ユーザーで開く。A を終了、再起動、切断しない。同じ OS ユーザーの他プロセスを信頼できない環境では使用しない。従来の一括モードは以下のコマンドから ` -- --session` を除く。その場合は B での検証・再入力はできない。

同じ A で実行する。各プロンプトを待って一行ずつ入力し、期限直前には貼り付けない。

```bash
npm run --silent verify:access -- --session
```

表示されたファイル名と Temporary redirect を確認。A はそのまま待機。設定は Git 対象外の `.access-check/` に保存され、秘密鍵・クライアント秘密は含まない。入力は非表示。全体の有効時間は約 15 分、ログイン開始後は最長 5 分。時間不足なら中止して片付ける。

## B — 検証 Worker だけを一時公開

ログイン済みなら再ログイン不要。必要時のみ [device flow](https://developers.cloudflare.com/workers/wrangler/commands/general/) で `npx wrangler login --device --browser=false`。本人の端末だけで対象アカウントを確認。

```bash
npx wrangler whoami
read -r -p 'Dedicated account ID: ' CLOUDFLARE_ACCOUNT_ID
export CLOUDFLARE_ACCOUNT_ID
read -r -p 'Temporary Worker name only, without domain: ' relay
check_relay() {
  [[ "$relay" =~ ^orqst8-verify-[a-f0-9]{16}$ ]] &&
  [[ -n "$CLOUDFLARE_ACCOUNT_ID" ]] &&
  node -e 'const c=require("./.access-check/"+process.argv[1]+".json");if(c.name!==process.argv[1]||c.main!=="../scripts/access-relay.mjs"||Number(c.vars.EXPIRES)<=Date.now()/1000)process.exit(1)' "$relay"
}
cfg=".access-check/$relay.json"
check_relay && npx wrangler deploy --dry-run --config "$cfg"
```

Worker 名は A のホストの先頭ラベル。アカウント、未使用のランダム名、relay 専用 entry、workers_dev=true、preview_urls=false、ログ無効、ORIGIN・EXPIRES・PUBLIC_KEY・STATE_HASH のみであることを確認。既存 Worker、D1、Secrets、追加リソース、課金、上書きの表示が出たら中止。**以下の deploy は一時 Worker のみ即時公開する。** 本番の候補アップロード・手動昇格とは独立している。

```bash
check_relay && npx wrangler deploy --config "$cfg"
```

実際の URL が A の origin と完全一致し、Dashboard でもログ無効を確認する。違えばログインせず片付けへ。

## ブラウザと A・B — 所有者が一回だけログイン

1. Zero Trust → Access controls → Applications → 対象 SaaS OIDC → Edit。Redirect URLs を一時的に **A が表示した HTTPS URL 1 件だけ** にする。末尾は `/auth/callback`。ワイルドカード・末尾スラッシュなし。client、PKCE、ポリシーを再確認。
2. A がまだ待機中と確認し `READY` と Enter。自分の A が生成した URL だけを専用ブラウザで開く。iPhone では端末のリンクを直接開ける場合はそれを使い、選択コピー時は途中の改行・欠落に注意する。外部の整形サイトや短縮 URL は使わない。issuer と redirect_uri を照合。自分の Cloudflare アカウントで MFA を確認し、ログインする。他人からの URL や応答は使わない。
3. 戻り先が一時ホストであることを確認。**「暗号文を全文コピー」** をタップし「全文コピーしました」を確認する。失敗した場合は「暗号文を全選択」を押して端末の「コピー」を使う。必要なら暗号文欄を長押しし「すべてを選択」→「コピー」。欄の折り返しは表示だけ。ページ全体やアドレスバーをコピーしない。再読み込みしない。

### B — JWE だけを再入力できる独立タスク

分割モードでは A に `Session ready` が出ていることを確認。B は上で deploy に使ったターミナル。引数は公開の一時 Worker 名のみ。コマンドのコピーで暗号文を上書きした場合は、開いたままの検証ページからもう一度全文コピーする。

```bash
npm run --silent verify:access:token -- "$relay"
```

- B の `Use the copy button...` が入力待ちの間に暗号文を一行だけ貼り Enter。B は Secret を求めない。従来の一括モードのみ、上のコマンドを省略して A に貼る。
- **B が STOP RELAY_SHAPE_RETRY または STOP RELAY_DECRYPT_RETRY の場合のみ**、同じページ・同じ試行であることを確認し、A の期限内に B のコマンドだけを再実行できる。再デプロイ・再ログイン不要。改行の手修正や自動結合はしない。B の貼り付け前の Ctrl+C でも A は維持される。
- B が `Continue in terminal A.` と表示したら A に戻る。自分の B からの操作に対応しない入力要求は拒否して中止する。A は暗号文を受理すると受付を閉じる。以後は交換の通信断や結果不明も含め再利用禁止。`SESSION_CHECK_A` では A の状態を確認し、再送しない。
- `SESSION_UNAVAILABLE`、`SESSION_PERMISSIONS` では VM・ユーザー・一時名・A の稼働を確認。権限を広げない。A の期限は開始から約 15 分、認可 URL 発行後は最長 5 分で、B から延長できない。認可コード自体が先に失効することもある。期限切れ・中止時は B も Ctrl+C で終了し片付ける。
- A は `/tmp/<一時Worker名>-<UID>/input.sock` を専用ディレクトリ 0700、ソケット 0600 で作成する。B は所有者と権限を確認し暗号文だけをローカル転送する。外部への JWE 送信や鍵のファイル保存は行わない。通常終了・捕捉可能な中断では削除する。強制終了で残ったパスは再利用しない。

### A — コード交換と ID トークン検証

1. A で `Enter client secret locally (hidden).` と表示され、まだ検証プロセスが待機中の場合だけ、本人の管理庫から client secret を入力して Enter。シェルのプロンプトに戻っていたら絶対に貼らない。ブラウザ・引数・Worker に秘密を入れない。
2. 終了コード 0 で表示された sub を本人の管理庫へ保存する。想定外のユーザーなら破棄。自動登録されない。失敗時は検証を緩めず、時計、URL、client、PKCE、Basic、認証方式と有効期限を再確認する。成功も失敗も次へ進む。

## 必ず片付ける

1. **最初に** Access アプリから一時 redirect を削除。事前に控えた自分が管理する安全な URL のみ復元。安全な URL がない場合は本人専用 Allow を外してアクセスを止め、一時ホストが登録されたまま Worker を削除しない。安全な戻り先への置換・登録解除を先に完了する。
2. A が待機中なら Ctrl+C。入力表示が戻らなければ `stty echo`。B で [削除対象](https://developers.cloudflare.com/workers/wrangler/commands/workers/)を確認。期限切れでも削除は必要。下記は **ランダム名の検証 Worker のみ**。削除確認に表示されたアカウント・名前が違う場合は承認しない。

```bash
[[ "$relay" =~ ^orqst8-verify-[a-f0-9]{16}$ && -n "$CLOUDFLARE_ACCOUNT_ID" ]] &&
  npx wrangler delete "$relay" --dry-run --config "$cfg"
# 表示を確認した後だけ実行
[[ "$relay" =~ ^orqst8-verify-[a-f0-9]{16}$ && -n "$CLOUDFLARE_ACCOUNT_ID" ]] &&
  npx wrangler delete "$relay" --config "$cfg"
```

3. Dashboard で一時 Worker の消滅と、既存 Worker の非公開・自動デプロイ無効を確認。B で生成した JSON 1 件だけを削除し、A と B を閉じる。クリップボードと端末の履歴表示を消し、専用ブラウザを閉じる。タイムアウトは Worker 自体を削除しない。
4. 同じ client で別の新規試行を行い sub の一致を確認。違えば固定せず停止。検証結果は成否と停止した段階だけを共有する。**ここまでで終了**。本番 Secret の投入や公開には別途レビューと本人承認が必要。
