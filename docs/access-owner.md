# 所有者の次の作業 — Cloudflare Access でログインできるか確認する

2026-12-31 調査。**今回は手順 1〜4 の確認まで。Google OIDC の作成、Worker の変更、公開、Builds の有効化は不要。** 操作は所有者が行う。手順 4 までに料金、権限、ドメインの問題があればその場で止める。設定画面の値やスクリーンショットをチャットへ貼らない。

本人報告では専用 Free アカウントの Worker `orqst8`、D1 `orqst8-production` があり、migration と bootstrap INSERT は実行済み。再作成・再投入しない。自動デプロイは無効のまま。専用アカウントの設定内容、Zero Trust 契約、IdP、ルートはこのレビューでは照会していない。

## 1. 事前確認

- 所有者の Cloudflare アカウントで MFA を有効にし、復旧手段を別保管。アカウント自体の MFA と、個々のログインでの再認証・MFA の証明は別に確認する。[2026-05-19 発表](https://developers.cloudflare.com/changelog/post/2026-05-19-cloudflare-as-identity-provider/)
- Cloud Shell で本人がログイン済みなら再認証は不要。必要な時だけリポジトリのルートで `npx wrangler login --device --browser=false` を実行し、表示先を確認して本人だけがコードを入力する。`npx wrangler whoami` で対象をローカル確認。これは管理用の認証で、アプリへのログインとは独立。[Wrangler login](https://developers.cloudflare.com/workers/wrangler/commands/general/)
- CLI で既存 IdP とアプリを確認できる場合は、導入済みの cf で `cf zero-trust identity-providers list --help` と `cf zero-trust access applications list --help` を先に確認する。利用できなければ、以下の Dashboard 手順だけで進めてよい。管理権限や MCP を新たに委任する必要はない。

## 2. Zero Trust Free とログイン元

1. iPhone Safari で [Dashboard](https://dash.cloudflare.com/) → 専用アカウント → **Zero Trust**。既存組織なら Settings で team name とプランを確認。新規ならチーム名を選び **Zero Trust Free** を選択。Workers Free と別に確認する。[公式の開始手順](https://developers.cloudflare.com/cloudflare-one/setup/)では Free でも支払い情報の入力が必要。登録を望まない場合、金額がゼロ以外、試用後の有料移行、Free が選べない場合は確定せず中止。[プラン比較](https://www.cloudflare.com/ja-jp/plans/zero-trust-services/)
2. **Integrations → Identity providers** で Cloudflare を確認。[2026-06-18 の変更](https://developers.cloudflare.com/changelog/post/2026-06-18-cloudflare-idp-default/)以後の新規組織では既定だが、既存設定も必ず見る。未登録時だけ Add new identity provider → Cloudflare。**Restrict to account members** を有効化。共有組織で他アプリに影響する場合は中止。[設定と CLI 例](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/cloudflare/)
3. コールバックに使う所有・管理済みの HTTPS ホストを一つ決める。未定ならここで止める。DNS や Worker へのルートはまだ追加しない。管理用の Cloudflare OAuth client を作る必要はない。

## 3. 専用 SaaS OIDC アプリを登録

[Generic OIDC 公式手順（2026-12-08 更新、Dashboard・CLI・API）](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)に沿って次の値を設定する。既存同名アプリがあれば用途確認まで変更しない。

| 場所 | 設定 |
|---|---|
| Zero Trust → Access controls → Applications → Create new application | SaaS application → カスタム名 `orqst8-owner` → OIDC → Add application |
| Redirect URLs | `https://<所有ホスト>/auth/callback` の完全一致 1 件のみ。ワイルドカード、末尾の /、第三者の検証サイトを使わない |
| Scopes / Flow | `openid` のみ。既定の code、PKCE 有効。API 表記は `authorization_code_with_pkce`。Implicit、Hybrid、refresh は使わない |
| Identity providers | Cloudflare だけを選択。全 IdP、OTP、端末セッションによる代替認証を許可しない |
| Access policies | Allow を 1 件だけ。Include → Emails に所有者の正確なメール 1 件。Require → Cloudflare Account Member に専用アカウントを指定。Everyone、Bypass、Service Auth、共有 Allow を付けない |

[Include は OR、Require は AND](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)。アカウント所属だけでは将来の追加メンバーを排除できない。メールは入口の制限にだけ使う。メンバー条件とメールを両方 Include にしない。保存前にポリシーと対象アプリを読み直す。Free で選択不可、PKCE と秘密の併用不可、他者も許可されるなら停止する。

Client secret は作成時にのみ取得できる前提で、本人のパスワード管理庫へ直接保管。Client ID と Configuration endpoint も非公開で記録する。秘密が発行されなければ現行方式は保留。紛失時は再発行または専用アプリ再作成の影響を確認し、旧情報を無効化する。

## 4. 公開メタデータの照合と停止点

Configuration endpoint はアプリ画面から取得し、ホストとパスを本人が照合する。基準となる issuer は `https://<team>.cloudflareaccess.com/cdn-cgi/access/sso/oidc/<client-id>`。その直下が次の対応になる。[公式のエンドポイント表](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/)

| アプリの項目 | issuer に足すパス |
|---|---|
| Configuration endpoint | `/.well-known/openid-configuration` |
| authorization_endpoint | `/authorization` |
| token_endpoint | `/token` |
| jwks_uri | `/jwks` |

Safari で Configuration endpoint の JSON を閲覧するか、Cloud Shell で次を実行する。秘密もログイン Cookie も不要。リダイレクト先には追従しない。

```bash
read -r -p 'Configuration endpoint: ' discovery
curl -fsS --proto '=https' "$discovery" | jq '{issuer,authorization_endpoint,token_endpoint,jwks_uri,response_types_supported,id_token_signing_alg_values_supported,code_challenge_methods_supported,token_endpoint_auth_methods_supported}'
unset discovery
```

**ここで停止。** [実装](../apps/api-worker/src/production.ts)と比較し、所有者から共有するのは各項目の対応可否・記載なし・エラー種別だけでよい。確認できない項目を「対応」とみなさない。

| 公式資料から確認した範囲 | 判定に必要な追加証拠 |
|---|---|
| アプリ固有の issuer と鍵 URL、認可コードと PKCE の選択肢あり | 正確な issuer と各 URL、code、S256、RS256、client_secret_basic の広告を照合。実際の同時利用、鍵更新、署名検証は未確認 |
| openid は固有識別子を含む | client ごとの sub の実値・継続性、nonce の返却、aud が単一の client ID、azp があれば同じ値、発行から 300 秒以内かつ期限内を試験 |
| IdP と所属を制限可能 | 別メンバー・別アカウントの拒否、MFA の実効性、ログアウトと失効は実機で確認。MFA を毎回強制する要件がある場合は別途保証できるまで不可 |

## 5. 開発側の次の検証と、合格後だけ行う作業

現行コードは owner が未設定だと起動を拒否する。初回訪問者を自動登録しない。管理画面等で当該 client の sub を独立確認できなければ、**次の PR** で所有者が実行する隔離した一時検証用クライアントを設計する。同じ client の厳密な callback を使い、公開前のアクセス制限と所有者本人の立会いを必須にする。state・PKCE・nonce・署名・issuer・aud・期限を検証し、本人専用の画面だけに sub を表示。セッション発行・業務 DB 接続・ログ出力なし。再ログインで一致を確認し、検証経路は削除する。別 client の sub や Access のユーザー一覧 ID を転用しない。

Basic 非対応なら公式証拠と負試験を揃えて認証方式変更を別途レビュー。署名、PKCE、nonce の検証を省略しない。SaaS 方式が合わなければ[代替案](cloudflare-native.md)へ進む。

全条件を満たして初めて[初回手順 3〜6](cloudflare-first-release.md)に戻る。origin、各 URL、client、secret、owner を `OIDC_CONFIG` にまとめ、machineAudience は省略。保護された端末で検証し、非公開の監査済み既存版にのみ `npx wrangler versions secret put OIDC_CONFIG --name orqst8` の対話入力を使う。Secret 変更版も手動承認。Secret を Build 変数・Git・コマンド引数へ渡さない。[Secrets の挙動](https://developers.cloudflare.com/workers/configuration/secrets/)

想定外の許可があれば専用 Allow を外し他の許可がないことを確認。利用開始後なら公開停止、D1 セッションと試行の削除、IdP 側の失効も行う。Access の変更だけで既存のアプリセッションが消えるとは仮定しない。
