# iPhone で UI だけを確認する（所有者用）

**本番の orqst8、D1、既存の SaaS OIDC、Builds は変更しない。** この手順では `wrangler deploy`、`versions upload`、Version URL を使わない。既存の非公開 Worker の URL 設定に触れないため、空の専用 Worker `orqst8-ui-preview` の下にネイティブ Preview `screen` を作る。[Version URL は本番リソースを使う](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)。

現行 React 画面のサンプル。作成、レビュー、メッセージ、停止は表示中のタブ内だけ。再読み込みでリセット。業務データを入力しない。予算は [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) のリクエスト・CPU 枠を消費する。[Previews](https://developers.cloudflare.com/workers/previews/) は Free で Worker あたり 100 件。課金やプラン変更が必要なら中止。

## 1. Cloud Shell で準備

レビュー済みのコミットをクリーンな作業コピーで使用する。Node 24、Wrangler 4.177.0 を想定。専用アカウントの本人だけが実行する。

```bash
npm ci --include=dev && npm test
npx wrangler preview --help
npx wrangler whoami
read -r -p 'Dedicated account ID: ' CLOUDFLARE_ACCOUNT_ID
export CLOUDFLARE_ACCOUNT_ID
```

未ログインなら `npx wrangler login --device --browser=false`。必要な Wrangler は 4.135.0 以上。ロック版の preview は open beta で **--dry-run はない**。手元だけで試す場合は `npm run ui:local`（127.0.0.1:8791、模擬 Access、停止は Ctrl+C）。Cloud Shell の Web Preview で共有しない。

## 2. 初回だけ、空の親 Worker を作る

既に専用の空 Worker があれば用途と設定を確認して次へ。同名の別用途、未知の設定・秘密、既存 Preview があれば止める。[Create Worker API](https://developers.cloudflare.com/api/workers/methods/create/) でコードなし、通常 URL 無効、Preview 用サブドメイン有効の親だけを作る。アカウントを限定した一時的な Workers Scripts Write 権限の API トークンを本人の非共有端末だけで使用し、作業後すぐ失効させる。Wrangler の保存済み認証情報は抽出しない。

```bash
set +x
create_ui_parent() {
  [[ "$CLOUDFLARE_ACCOUNT_ID" =~ ^[a-f0-9]{32}$ ]] || return 1
  local key
  read -rs -p 'Short-lived API token: ' key || return 1
  printf '\n'
  printf 'Authorization: Bearer %s\n' "$key" |
    curl --fail --silent --show-error -H @- -H 'Content-Type: application/json' \
    --data '{"name":"orqst8-ui-preview","subdomain":{"enabled":false,"previews_enabled":true}}' \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/workers" |
    jq -e '.success and .result.name=="orqst8-ui-preview" and .result.subdomain.enabled==false and .result.subdomain.previews_enabled==true'
}
create_ui_parent
```

結果が true 以外なら状態確認まで再実行しない。Dashboard で同名の空 Worker と専用アカウントを確認する。実コードのない親で Access を設定できなければ中止する。

## 3. アップロード前に所有者だけに制限

1. Zero Trust → Access controls → Policies で専用の再利用可能な Allow を作る。Include は Emails に本人のアドレス 1 件、Require は Cloudflare Account Member に専用アカウント。本人 MFA、Cloudflare IdP のみを使う。全員、ドメイン単位、全メンバーだけの許可、Bypass、Service Auth は不可。
2. Workers & Pages → **orqst8-ui-preview** → Access → Protect this Worker behind Access → **Previews only** → 上のポリシーだけ → Apply Access。全 Worker、All traffic は選ばない。[公式手順](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)・[Allow ポリシー](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
3. Zero Trust の該当する新しい Self-hosted アプリで対象がこの Worker の Preview のみ、許可が本人だけと再確認し、Application Audience (AUD) Tag を控える。SaaS OIDC の client ID とは別。保護を確認できなければ公開しない。

## 4. Preview を一件作る

```bash
read -r -p 'Preview Access AUD: ' UI_ACCESS_AUD
read -r -p 'Sole owner email: ' UI_OWNER_EMAIL
UI_ACCESS_AUD="$UI_ACCESS_AUD" UI_OWNER_EMAIL="$UI_OWNER_EMAIL" npm run ui:build
unset UI_OWNER_EMAIL UI_ACCESS_AUD
```

成功時だけ `.ui-preview/remote/wrangler.json` を確認。親名は orqst8-ui-preview、previews.vars に照合用ダイジェスト 1 件のみ。通常のデプロイ設定にはその値がない。設定の workers_dev と preview_urls は誤って通常デプロイした場合に備え false。[Preview の設定](https://developers.cloudflare.com/workers/previews/configuration/)は親のルーティング設定を変更しない。UI は Worker から直接返し、Static Assets 経由で失われる ctx.access が欠けた場合も拒否する。ローカル用設定はアップロードしない。

```bash
cfg=.ui-preview/remote/wrangler.json
npx wrangler preview --name screen --config "$cfg" --ignore-base-config
```

親の新規作成や上書き、別の binding を尋ねられたら拒否。出力の **Preview URL** は `https://screen-orqst8-ui-preview.<アカウントのサブドメイン>.workers.dev`。**Deployment URL** も記録する。URL なしなら本番に触れず中止。Preview の URL と Deployment の URL はどちらも同じ制限が必要。コマンドの再実行は同名 Preview の更新になる。

## 5. 確認と片付け

- まず未ログインのブラウザまたは Cookie なしの `curl -sS -o /dev/null -w '%{http_code}\n' "$url"` で、両 URL の / と /ui.js が Access ログインに転送されるか拒否されることを確認する。url には表示された URL を個別に指定。匿名で 200 なら即削除。許可外ユーザーは認証後も拒否される必要がある。
- iPhone の Safari で Preview URL を開く。本人認証後に UI PREVIEW の表示、操作、再読み込みによる初期化を確認。本人でも 403 なら AUD、メール、Access の適用先を確認する。制限を外して試さない。
- 終了時は下記で **screen だけ** を削除し、両 URL が UI を返さないことを確認。継続利用しない場合は専用の空の親を Dashboard で削除し、その後に専用 Access アプリ・ポリシーだけを整理する。保護を先に外さない。

```bash
npx wrangler preview delete --name screen --config .ui-preview/remote/wrangler.json
```
