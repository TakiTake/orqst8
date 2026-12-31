# Phase 1 — 所有者だけで Access OIDC を検証する

**既存の業務 Worker は非公開、D1 は paused のまま。** 移行、初期化、Secret 投入、Builds 変更、ドメイン移管はしない。以下は所有者がレビュー後に行う一時検証。公開するのはランダム名の独立した Worker 1 個のみ。公開自体を許可しない場合はローカル試験までで止める。

## 何を確認するか

[Cloudflare の Generic OIDC 手順](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)に従い、**既存の同一 SaaS OIDC client** を使う。報告された discovery は openid、code、authorization_code_with_pkce、RS256、public subject を示した。Basic と POST は非標準の token_endpoint_auth_methods にあり、code_challenge_methods_supported は省略されていた。これは一事例。実ログイン成功や PKCE の強制は証明しない。

1. [CLI](../scripts/verify-access.mjs) が issuer 配下の discovery と各 URL を照合。標準の認証方式フィールドがあれば優先し、なければ短いフィールドを確認。明示的な非対応は拒否。S256 の記載がなくても必ず S256 を送る。
2. [一時 Worker](../scripts/access-relay.mjs) は指定ホストの GET /auth/callback のみ処理。state のハッシュと期限を確認し、応答 URL を一時公開鍵で JWE にしてブラウザに返す。秘密鍵と PKCE verifier は CLI メモリだけに存在。Worker はトークン交換・ユーザー登録・セッション発行をせず、D1、KV、アプリの秘密も持たない。
3. 所有者が自分のブラウザから暗号文を CLI へ一度だけ渡す。CLI は state と戻り先を再検証し、[本番コード](../apps/api-worker/src/production.ts)と同じ oauth4webapi で S256 + client_secret_basic を使用。POST 認証への切替なし。署名は固定の JWKS で RS256、issuer、単一 aud、azp、nonce、発行時刻、期限を検証する。成功時の標準出力は sub 一行だけ。本人の照合・固定は別工程。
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
npm run --silent verify:access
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

## ブラウザと A — 所有者が一回だけログイン

1. Zero Trust → Access controls → Applications → 対象 SaaS OIDC → Edit。Redirect URLs を一時的に **A が表示した HTTPS URL 1 件だけ** にする。末尾は `/auth/callback`。ワイルドカード・末尾スラッシュなし。client、PKCE、ポリシーを再確認。
2. A がまだ待機中と確認し `READY` と Enter。自分の A が生成した URL だけを専用ブラウザで開く。issuer と redirect_uri を照合。自分の Cloudflare アカウントで MFA を確認し、ログインする。他人からの URL や応答は使わない。
3. 戻り先が一時ホストであることを確認。表示される **ページ本文の暗号文だけ** を A の入力待ちに貼って Enter。アドレスバーの URL は使わない。再読み込みしない。表示が違えば中止。
4. A で `Enter client secret locally (hidden).` と表示され、まだ検証プロセスが待機中の場合だけ、本人の管理庫から client secret を入力して Enter。シェルのプロンプトに戻っていたら絶対に貼らない。ブラウザ・引数・Worker に秘密を入れない。
5. 終了コード 0 で表示された sub を本人の管理庫へ保存する。想定外のユーザーなら破棄。自動登録されない。失敗時は検証を緩めず、時計、URL、client、PKCE、Basic、認証方式と有効期限を再確認する。成功も失敗も次へ進む。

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
