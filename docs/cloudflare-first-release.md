# orqst8 初回リリース手順（所有者専用）

専用 Free アカウントに既存の Worker **orqst8** がある前提。以下は未実施。各段階で所有者が承認し、対象や表示が違えば中止。公開を伴う作業は最後に独立して判断する。ローカルの `wrangler.local.jsonc`、`.dev.vars`、`infra/local-fixture.sql` をリモートに使わない。

CLI は信頼できる端末で Node 24 とリポジトリの Wrangler を使用。iPhone は [Dashboard](https://dash.cloudflare.com/) で専用アカウントを選択し、必要なら Safari の「デスクトップ用Webサイトを表示」を使う。長い SQL の分割貼付や秘密値の共有は避け、CLI 必須箇所は端末を利用できるまで保留。MCP は不要。

## Google Cloud Shell での事前確認・復旧

ブラウザから [Cloud Shell](https://shell.cloud.google.com/) を開き、リポジトリのルートで実行する。この節だけなら Cloudflare へのログインは不要。Google Cloud の認証と Cloudflare の認証は独立している。

1. `git status --short --branch` と `git rev-parse HEAD` で作業場所と版を確認。未保存の作業があれば切り替えず別ディレクトリに clone する。変更のない作業コピーを更新する場合は `git switch main && git pull --ff-only origin main`。失敗したら中止し、強制リセットしない。
2. `node -v` と `npm -v` を確認。CI と同じ Node 24 を使う。別バージョンで `command -v nvm` が使える場合は `nvm install 24 && nvm use 24`。利用できなければ [Node.js の手順](https://nodejs.org/en/download) で Node 24 を用意してから再確認。シェルを開き直した時も確認する。
3. main 更新後は lockfile から依存を入れ直す。`npm ci` は既存の node_modules を置き換える。以下は最初の失敗で止める。

```sh
npm ci --include=dev &&
npm ls oauth4webapi wrangler vite --depth=0 &&
node --input-type=module -e 'import "oauth4webapi"; console.log("import OK")'
```

4. 手順2で確認済みの `ORQ_D1_ID` を同じシェルに設定してから `npm run check:cloudflare` を実行する。未設定なら先に手順1、2へ進む。成功の目印は Wrangler の `--dry-run: exiting now.` と終了コード 0。Vite の成功だけでは Worker の検証は終わっていない。

| 表示 | 対処 |
|---|---|
| `USE cf, THE CLOUDFLARE CLI` | 推奨 CLI の案内。後続のエラーと終了コードを確認する。今の手順ではリポジトリの Wrangler を使う。[cf への移行](https://developers.cloudflare.com/cf/wrangler/migrate/) は設定・コマンドも変わるため別途レビューする。 |
| `Could not resolve "oauth4webapi"` | 認証導入前の node_modules を残した場合に再現。上の手順3からやり直す。個別の追加インストール、lockfile 削除、外部モジュール扱いでの回避は不要。 |
| `Wrangler requires at least Node.js` | ロック済み Wrangler 4.177.0 は Node 22.19.0 以上が必要。Node 24 に切り替え、手順3を再実行する。 |

解消しない場合は SHA、Node/npm の版、上の npm ls の結果、最初に失敗したコマンドとエラーの前後だけを共有する。環境変数一覧、認証情報、アカウントや DB の ID、ログ全体は送らない。

## 1. 変更前の確認

- この PR のレビュー・マージ後、保護された main の CI 成功と SHA を確認。GitHub Settings → Rules → Rulesets でレビューと CI を必須にし、直接 push を禁止。これを担保できない場合は接続しない。GitHub に Cloudflare の鍵を登録しない。
- `npm ci` → `npx wrangler login`（本人のブラウザで OAuth）→ `npx wrangler whoami`。複数アカウントなら専用の ID をローカルで `CLOUDFLARE_ACCOUNT_ID` に指定。権限を分ける場合は対象アカウントの D1 Edit と Workers Scripts Edit を作業ごとに短期間だけ許可。トークンは端末の秘密管理経由で渡す。
- `npx wrangler deployments list --name orqst8` と Workers & Pages → orqst8 → Deployments で現行版 ID、通信割合、コードを記録。初期コードが信頼できること、既存デプロイがあることを確認。Settings → Domains & Routes で workers.dev、Preview URLs、公開ルートを無効にし、トリガーも確認。既存利用者がいれば停止して別途計画。Settings → Build で自動デプロイと Preview Builds は無効のまま。既存接続がある場合は二重接続しない。
- Billing と Usage で Free、D1 容量・読み書き、Workers CPU・リクエスト数、Builds 分数の余裕を確認。超過時は停止し、有料化しない。

## 2. 専用 D1 とローカル検証

```sh
npx wrangler d1 list
# 同名 DB が存在しない場合だけ
npx wrangler d1 create orqst8-production
```

iPhone は Storage & databases → D1 SQL Database → Create → 名前を `orqst8-production` にする。既存の場合は所有者と用途を確認。Overview の UUID を照合。自動の設定ファイル編集を断る。以下の値は本人の端末だけで置換する。

```sh
export ORQ_D1_ID='<確認済みUUID>'
npm run typecheck && npm test && npm run check:cloudflare
npx wrangler d1 migrations list orqst8-production --remote --config wrangler.production.jsonc
```

`check:cloudflare` は設定生成、専用 UI ビルドと dry-run のみ。生成ファイルは毎回上書きされ Git 対象外。Worker 名 orqst8、DB と ASSETS、production、全リモート URL 無効を確認。UUID の実在は自動判定しない。

D1 → 対象 DB → Time Travel で復旧時点を記録。既存データがあれば暗号化した保管先にもエクスポート。SQL をレビューし、新規 DB なら 0001_core と 0002_identity の順であることを確認。承認後のみ実行する。

```sh
npx wrangler d1 migrations apply orqst8-production --remote --config wrangler.production.jsonc
npx wrangler d1 migrations list orqst8-production --remote --config wrangler.production.jsonc
```

iPhone の D1 → Console は確認用。移行履歴とトリガーを保つため migration は CLI で行う。初期化は新規の空 DB に一度だけ、Console で次の SQL を実行する。既存行があれば上書きしない。

```sql
INSERT INTO runtime_config(singleton,revision,paused) VALUES(1,'bootstrap',1);
SELECT * FROM runtime_config;
SELECT count(*) FROM machine_grants;
```

paused=1、grant 0 件、プロジェクトなしが初期状態。bootstrap は適用済み Git SHA を意味しない。移行失敗時は候補を昇格せず履歴と実スキーマを比較。部分適用を手動で成功扱いにしない。

## 3. 所有者の OIDC

1. 信頼できる IdP で専用の confidential Web client を作成。認可コード、PKCE S256、scope openid、client_secret_basic、RS256、query での応答を有効にする。所有者だけにアプリを割り当て MFA を必須にする。ワイルドカードなしで予定 HTTPS origin に `/auth/callback` を足した URI を一つだけ登録。まだ公開しない。
2. IdP の公式 discovery 情報から issuer（末尾スラッシュも一致）、authorization_endpoint、token_endpoint、jwks_uri を固定。所有者のこの client 向け sub を IdP 管理画面等で独立確認する。メール、表示名、初回訪問者から推定しない。確認できなければ停止。
3. 以下の形で JSON を作る。origin はパス・末尾スラッシュなし。値は全て置換し、改行なしの JSON として安全に扱う。任意の machineAudience は初回には指定しない。

```json
{
  "origin": "https://<専用ホスト>",
  "issuer": "<issuer>",
  "authorization_endpoint": "<HTTPS URL>",
  "token_endpoint": "<HTTPS URL>",
  "jwks_uri": "<HTTPS URL>",
  "client": "<client ID>",
  "secret": "<client secret>",
  "owner": "<確認済みsub>"
}
```

リポジトリ外の権限 600 のファイルを使う場合は `node scripts/check-oidc.mjs < "$PRIVATE_JSON"` で形式のみ確認。本物の値を Git、チャット、シェル引数、ビルド変数、ログに入れない。

4. **旧コードに秘密を渡せるか再確認**。非公開で監査済みの既存版に対してのみ `npx wrangler versions secret put OIDC_CONFIG --name orqst8` のプロンプトへ JSON を入力。新しい設定版 ID を記録し、Deployments で変更が Secret のみと確認して手動承認後にその版を有効化する。通常の `secret put` は即時反映されるので避ける。iPhone は Settings → Variables and Secrets → Add → Secret → OIDC_CONFIG。保存で即時 Deploy される表示なら中止し CLI に戻る。不要になったローカルコピーは安全に廃棄。ローテーションも同じ手順。既存セッションは設定変更で無効になるため、旧版への復帰前にはセッションも削除する。

## 4. Workers Builds のみで候補を作る

- GitHub App を初めて承認する場合、Settings → Build(s) → Connect → GitHub → Only select repositories → TakiTake/orqst8 のみ。既定の deploy コマンドのまま保存しない。接続時点でビルドが走り得る。専用の Cloudflare 管理 build token を使い、権限を確認。昇格もできる権限なので信頼境界は保護された main と設定管理者。D1 データ編集や DNS 編集を許可しない。
- [Builds API 手順](cloudflare-delivery.md) の生成 JSON を確認するか、iPhone の Settings → Build → Build configuration に次を設定。既存接続なら編集。Preview Builds と旧式の非 production branch builds を両方無効化。自動起動を無断で再開しない。設定が分離できない場合は接続前に停止。

| 項目 | 値 |
|---|---|
| Production branch / Root | main / `/` |
| Build variables | `NODE_VERSION=24`, `SKIP_DEPENDENCY_INSTALL=1`, `ORQ_D1_ID` に手順2の UUID |
| Build command | `npm ci && npm run typecheck && npm run build:cloudflare` |
| Deploy command | `test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && ./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc` |

- main のレビュー済み SHA に限り Builds から起動。既存の対象ビルドがあれば Retry build の SHA を確認。手動起動できない場合は、上の設定を読み戻したうえで所有者が別途承認した main 更新による候補作成まで待つ。手元からの deploy で迂回しない。
- ログで SHA・Build ID・候補 Version ID を記録。Deployments で旧版が 100% のまま、候補の DB UUID、ASSETS、ORQ_ENV、Secret 名、URL 無効を照合。Secret が欠けたら手順3、ビルド失敗ならコマンド・UUID・Node・ロックファイルを確認して停止。古い候補や未検証のブランチを昇格しない。

## 5. 手動昇格と公開ゲート

1. 保護された main の最新 SHA との一致、CI、DB、既存の接続先がないことを再確認。承認した版だけを Deployments → Deploy version で 100% に指定。CLI なら `npx wrangler versions deploy "${VERSION_ID}@100%" --name orqst8`。Version URL は本番 DB に届くため試験用に開けない。
2. **公開は別承認**。専用ドメイン管理、認可前のログイン連打と JWKS 取得に対するレート制限、クエリ・Cookie・Authorization のログ抑止、Free 内の運用、IdP の失効手順を確認。条件が揃わなければ非公開のまま。まず隔離した検証環境またはアクセス制限下で確認する。承認後のみ Settings → Domains & Routes → Add → Custom Domain で登録済み origin の専用ホストを指定。DNS 競合や料金表示で中止。別環境には別 DB・client・secret を用意する。
3. Safari のプライベートタブでログイン前にデータが出ないこと、所有者だけログインできること、bootstrap と停止中の表示、ログアウト後に再読込して再ログインが必要なことを確認。別ユーザーは拒否。Cookie は HttpOnly、Secure、SameSite=Lax。セッションは最長15分、IdP 側ログアウトとは独立。次の匿名チェックは両方 401 を期待する。

```sh
curl -i "$ORIGIN/api/inbox?project=demo"
curl -i -H "Origin: $ORIGIN" -H 'Content-Type: application/json' -d '{"type":"whoami"}' "$ORIGIN/api/commands"
```

4. エラー時は公開ルートを外してから調査。403 は origin、401 は sub・aud・署名・時計・PKCE・Cookie、503 は Secret・DB・移行履歴を確認。トークンや callback URL を共有しない。**実データ投入、停止解除、外部接続は禁止**。GitOps の適用・CAS・監査、ポリシー照合と個別接続の実機検証が別途必要。

## 6. 停止・失効・復旧

侵害時はまずルートと Builds を停止し、D1 Console で以下を実行。IdP 側でもアカウント・client・grant の無効化、秘密の交換を行う。失効前に処理開始したリクエストは取り消せない。

```sql
UPDATE runtime_config SET paused=1 WHERE singleton=1;
UPDATE machine_grants SET enabled=0;
DELETE FROM login_attempts;
DELETE FROM owner_sessions;
```

不具合時は Deployments → 直前の安全な版 → Rollback。秘密・ポリシーが古い版なら戻さず閉鎖を継続。D1 は別管理。原則は前方修正。Time Travel 復元は書き込みを停止し、復元点以後の消失を承認した場合のみ。復元後は失効処理を再実施し、権限と監査を再照合してから再開する。

[Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) · [Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Versions](https://developers.cloudflare.com/workers/versions-and-deployments/)
