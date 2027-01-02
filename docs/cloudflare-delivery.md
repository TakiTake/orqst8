# 本番運用ガイド

既存の個人用 orqst8 Worker が対象。所有者のログインとモバイル表示は確認済み。**次は GitOps 初回登録**。本番での 0003 適用、対象コードの昇格、登録は未確認のため、作業前に実状態を照合する。自動再開、外部接続、課金変更は行わない。

## 入口と配信の確認

- [Worker 単位の Access All traffic](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) を維持。本人の完全一致メール、専用アカウントのメンバー、MFA を要求。Bypass、Service Auth、別アプリによる上書きは禁止。
- 内側は [SaaS OIDC](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/saas-apps/generic-oidc-saas/) の orqst8-owner。本人限定、PKCE、openid、登録済み sub、リダイレクトは `https://orqst8.<専用サブドメイン>.workers.dev/auth/callback` のみ。匿名でアプリが開かず、本人だけが両方を通過することを確認。
- [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) は個人試験用。Browser Integrity Check の拒否と Access の判定を区別する。生成設定は workers_dev=false。実ルートは本人が別管理し、[版とトリガー](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)を毎回照合する。Version URLs、Preview Builds、通常の deploy、triggers deploy、リクエストのログ収集は禁止。
- [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) の既存 GitHub 接続は当該リポジトリとレビュー済み main に限定。CI に本番資格情報を渡さない。ビルド用権限は最小限。自動起動と他ブランチを無効にする。
- Root `/`、Production branch `main`、Build variables は `NODE_VERSION=24`、`SKIP_DEPENDENCY_INSTALL=1`、`ORQ_D1_ID` に確認済み UUID。実 Secret、sub、GitHub 側の本番資格情報は一切不要。
- Build command は `npm ci --include=dev && npm run typecheck && npm run build:cloudflare`。

## 既存環境を照合する

Cloud Shell の Bash で Node 24 または 26、npm 11.19.1 を使用。本番設定はまだ cf に移行していないため、ここだけプロジェクト固定の Wrangler を使用する。専用アカウントでログイン済みの端末に限る。以下は所有者が各段階を確認しながら同じシェルで実施する。生出力を共有しない。

```bash
set +x
read -rsp 'Production account ID: ' CLOUDFLARE_ACCOUNT_ID
echo
read -rsp 'Production D1 UUID: ' ORQ_D1_ID
echo
export CLOUDFLARE_ACCOUNT_ID ORQ_D1_ID
cfg=wrangler.production.jsonc
db=orqst8-production
(
 set -eu
 test -z "$(git status --porcelain)"
 git switch main
 git pull --ff-only
 test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
 git rev-parse HEAD
 npm ci --include=dev
 npm run check:cloudflare
 npx wrangler whoami
)
```

専用アカウント、DB、main の SHA と CI 成功を照合。並行 merge・Build・設定変更を止める。稼働版と復旧可能な版 ID を本人だけで控える。以下は読み取りのみ。

```bash
(
 set -eu
 npx wrangler deployments status --name orqst8 --config "$cfg"
npx wrangler d1 migrations list "$db" --remote --config "$cfg"
npx wrangler d1 execute "$db" --remote --config "$cfg" --command "SELECT revision,paused,(SELECT count(*) FROM agents) agents,(SELECT count(*) FROM projects) projects,(SELECT count(*) FROM machine_grants) grants FROM runtime_config"
)
```

## 初回だけの D1 変更

作業ツリーに変更がなく SHA 一致、bootstrap 1 行・paused=1・各件数 0・未適用は 0003_demo.sql のみが条件。違えば中止。[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) の bookmark を非公開で保存し、[バックアップ](https://developers.cloudflare.com/d1/wrangler-commands/#d1-export)の成功を確認。ファイルはセッション情報を含むので非公開・Git 外で保護し、不要になったら安全に破棄。

```bash
( set -eu
umask 077
backup=$(mktemp -d "$HOME/orq-backup.XXXXXXXX")
npx wrangler d1 time-travel info "$db" --config "$cfg"
npx wrangler d1 export "$db" --remote --config "$cfg" --output "$backup/before.sql" && test -s "$backup/before.sql"
)
```

本人承認後に [additive migration](https://developers.cloudflare.com/d1/reference/migrations/) のみ。登録記録用テーブルと demo 宛の machine_grants を拒否するトリガーを追加する。未適用がなくなったことを確認。

```bash
( set -eu
npx wrangler d1 migrations apply "$db" --remote --config "$cfg"
npx wrangler d1 migrations list "$db" --remote --config "$cfg"
)
```


0003 適用済みで未登録なら履歴・バックアップ・停止を再確認し、重複適用しない。既に登録済みなら登録を繰り返さない。Sandbox 専用の 0004 と 0005 は本番に適用しない。

## 候補の作成と手動昇格

Builds の Deploy command は次の一行。Cloud Shell では実行しない。既存の OIDC_CONFIG を維持し、空設定の追加や Secret の再投入はしない。

```sh
test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && ./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc
```


同じ SHA の正常な候補があれば再利用する。必要な場合だけ本人が起動する。

[手動起動](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/#start-a-production-build) は Settings → Builds → [Deploy Hooks](https://developers.cloudflare.com/workers/ci-cd/builds/deploy-hooks/) → main だけの一時 Hook。URL 自体が鍵。本人の Bash で以下を使い、起動後すぐ Hook を削除。自動起動を有効にしない。

```bash
( set +x
  IFS= read -rs -p 'One-use main hook URL: ' hook || exit 1
  [[ "$hook" =~ ^https://api\.cloudflare\.com/client/v4/workers/builds/deploy_hooks/[a-zA-Z0-9_-]+$ ]] || exit 1
  printf 'url = "%s"\n' "$hook" | curl -qfsS -o /dev/null -X POST --config -
)
```

Build の demo-sandbox 行の SHA と hash を main と demo.snapshot.json に照合。Deployments で当該 Build の出力版 ID、DB と ASSETS、ORQ_ENV、OIDC_CONFIG の Secret 継承、稼働版不変を確認。最新版という理由だけで選ばない。次は読み取りのみ。

```bash
read -rp 'Reviewed build version ID: ' version
npx wrangler versions view "$version" --name orqst8 --config "$cfg"
```

**本人がその版を承認した後のみ**同じシェルで実行する。

```bash
(
 set -eu
 git fetch origin main
 test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
 npx wrangler versions deploy "${version:?}@100%" --name orqst8 --config "$cfg"
 npx wrangler deployments status --name orqst8 --config "$cfg"
 git fetch origin main
 git rev-parse origin/main
)
```

## 登録と結果の確認

稼働 ID と main の一致を再確認。Worker は GitHub の最新 head をオンライン照合しないため、変更があれば中止。Access・ルートを維持し、匿名拒否を確認。iPhone で Owner ログイン → GitOps 初回登録 → 差分を確認。bootstrap、停止中、追加予定の権限、SHA と hash が一致したら Git 側から取得した 40 桁の SHA を入力し「停止のまま登録」を一回押す。**再開しない**。再読込し登録済み、Project、APPLIED CONFIG を確認。

```sh
npx wrangler d1 execute "$db" --remote --config "$cfg" --command "SELECT c.revision,c.paused,d.content_hash,(SELECT count(*) FROM audit WHERE action='config.apply') applies,(SELECT count(*) FROM machine_grants) grants FROM runtime_config c JOIN demo_registration d ON d.revision=c.revision"
```

1 行、承認 SHA、paused=1、hash 一致、applies=1、grants=0 で完了。[D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) 内で bootstrap 条件、登録、revision、監査を一括処理する。応答不明時は再照会。失敗時に行を消したり revision を戻したりしない。同じ版の再送は重複作成しない。新 SHA でも内容が同じなら元の登録を表示し revision は更新しない。変更・削除・再登録は未対応で拒否する。

## 停止・復旧と次のゲート

異常時は workers.dev を閉じ、Access と停止状態を維持。旧版の安全性と DB 互換性確認・承認後に旧 ID を改めて照合し手動で昇格する。DB は戻らない。原則は追加スキーマを残して前進修正。破損時のみ全書込停止・別承認後に Time Travel の restore --bookmark を検討。後続データの消失と失効済みセッション復活の危険があるため、再開前にセッションと認証試行を破棄し、grant 不在、停止、migration 履歴、監査を再検証する。

[Workers Free の CPU 上限](https://developers.cloudflare.com/workers/platform/limits/) と[D1 制限](https://developers.cloudflare.com/d1/platform/limits/) に対し 3 文書・6 文の固定 batch、手動照会のみ。実測は本人環境で要確認。上限超過なら停止。外部機械用には別の入口、プロバイダー検証、個別の短命資格情報・即時失効、書込時の権限世代と lease の照合、濫用制限と監査試験が必要。今回の Access ポリシーを広げない。MCP や外部製品との接続は未実装。


503 や版の取り違えが疑われる場合は閉鎖したまま `python3 scripts/owner-secret.py --inspect` で Secret 更新版 ID と稼働版を照合する。後続の通常版へ昇格済みなら履歴で継承を確認する。binding の存在だけでは内容を証明できない。[初回発行時の版照合と復旧記録](https://github.com/TakiTake/orqst8/blob/9584ccb2dc88e2aae4fc29a466d90c69985928ac/docs/owner-first-login.md) は調査用。初期化を再実行しない。
