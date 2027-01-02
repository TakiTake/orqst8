# Owner 向け初回登録とローカル Agent 検証

対象は既存の owner-only 環境。今回は空の bootstrap から demo-sandbox / demo-cli / developer を一度だけ追加する。本番では停止を維持し、タスクの往復は使い捨て環境で行う。実データ、実トークン、外部 AI は使わない。

## まず Cloud Shell で試す（Cloudflare ログイン不要）

レビュー対象を checkout したリポジトリ直下で Node 24 または 26、npm 11.19.1 を使用。

```sh
npm ci --include=dev
npm run demo:agent
```

[Miniflare](https://developers.cloudflare.com/workers/testing/miniflare/) の Worker と空のローカル D1 を毎回作成。Owner と Agent の独立したランダムな Bearer をメモリ内だけで使用する。初回登録、ローカルだけの再開、タスク作成、担当 inbox、claim、start、双方向メッセージ、submit、Owner の成果確認と承認を実行する。最後に succeeded と Revocation and expiry OK を確認。期限は 300 秒。終了時に破棄し、再実行は別の DB と別の資格情報になる。通常の開発用 DB や .dev.vars も不要。

## 変更をレビューする

制限は public、同時 1 件、日次 5 件、委任なし。developer は担当作業・成果・メッセージに限定。verified はこのローカル試験のみ。ほかの Agent は無効で、既存サンプル群は投影しない。正本は manifests 以下の YAML。認証情報を入れない。変更時は Python で tests/requirements.txt を導入し、次を実行する。

```sh
python scripts/build-snapshot.py --demo > /tmp/orq-demo.json && cp /tmp/orq-demo.json demo.snapshot.json
git diff -- manifests demo.snapshot.json
```

CI は全件の schema・参照を検査し生成物と比較。[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) は main と checkout の SHA 一致、全 YAML のパス・バイトハッシュ、対象 3 文書の正規化 SHA-256 を検査し [define](https://developers.cloudflare.com/workers/wrangler/configuration/#define) で同梱する。Git が使えない場合や SHA 不明なら停止。手元の通常の dry-run は同梱なし。実行時も内容と許可範囲を再検査する。適用 API が受け取るのは比較値のみ。任意の文書を送れない。

## 本番は本人のみ、以下の各段階で照合する

1. レビュー後の main の CI 成功を確認。Preview Builds は無効のまま。並行 merge・Build・更新を止め、[既存の確認手順](owner-first-login.md)で専用アカウント、稼働中の安全な旧版 ID、DB、Secret 名、本人限定 [Access All traffic](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) と OIDC を確認する。初回用の空 Secret や再投入、bootstrap INSERT は禁止。以下は既存の ORQ_D1_ID とアカウント設定を使う。値を共有しない。

```sh
git switch main && git pull --ff-only
git status --short
git rev-parse HEAD origin/main
npm ci --include=dev && npm run check:cloudflare
cfg=wrangler.production.jsonc
db=orqst8-production
npx wrangler d1 migrations list "$db" --remote --config "$cfg"
npx wrangler d1 execute "$db" --remote --config "$cfg" --command "SELECT revision,paused,(SELECT count(*) FROM agents) agents,(SELECT count(*) FROM projects) projects,(SELECT count(*) FROM machine_grants) grants FROM runtime_config"
```

2. 作業ツリーが空で SHA 一致、bootstrap 1 行・paused=1・各件数 0・未適用は 0003_demo.sql のみが条件。違えば中止。[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) の bookmark を非公開で保存し、[バックアップ](https://developers.cloudflare.com/d1/wrangler-commands/#d1-export)の成功を確認。ファイルはセッション情報を含むので非公開・Git 外で保護し、不要になったら安全に破棄。

```sh
umask 077
backup=$(mktemp -d "$HOME/orq-backup.XXXXXXXX")
npx wrangler d1 time-travel info "$db" --config "$cfg"
npx wrangler d1 export "$db" --remote --config "$cfg" --output "$backup/before.sql" && test -s "$backup/before.sql"
```

3. 本人承認後に [additive migration](https://developers.cloudflare.com/d1/reference/migrations/) のみ。登録記録用テーブルと demo 宛の machine_grants を拒否するトリガーを追加する。未適用がなくなったことを確認。

```sh
npx wrangler d1 migrations apply "$db" --remote --config "$cfg"
npx wrangler d1 migrations list "$db" --remote --config "$cfg"
```

4. [通常の候補作成](cloudflare-delivery.md)を使う。Build は `npm ci --include=dev && npm run typecheck && npm run build:cloudflare`、Deploy は次の候補 upload だけ。既に同じ SHA の正常な候補があれば重複作成しない。

```sh
test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && ./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc
```

5. Builds の demo-sandbox 行の SHA と hash を main と demo.snapshot.json に照合。候補 ID、OIDC_CONFIG の継承と DB binding、未昇格を [版確認手順](owner-first-login.md)で確認する。競合や不明点があれば中止。**本人がその ID を承認後のみ**実行。

```sh
read -rp 'Approved candidate ID: ' version
npx wrangler versions deploy "${version}@100%" --name orqst8 --config "$cfg"
git fetch origin main && git rev-parse origin/main
```

6. 稼働 ID と main の一致を再確認。Worker は GitHub の最新 head をオンライン照合しないため、変更があれば中止。Access・ルートを維持し、匿名拒否を確認。iPhone で Owner ログイン → GitOps 初回登録 → 差分を確認。bootstrap、停止中、追加予定の権限、SHA と hash が一致したら Git 側から取得した 40 桁の SHA を入力し「停止のまま登録」を一回押す。**再開しない**。再読込し登録済み、Project、APPLIED CONFIG を確認。

```sh
npx wrangler d1 execute "$db" --remote --config "$cfg" --command "SELECT c.revision,c.paused,d.content_hash,(SELECT count(*) FROM audit WHERE action='config.apply') applies,(SELECT count(*) FROM machine_grants) grants FROM runtime_config c JOIN demo_registration d ON d.revision=c.revision"
```

1 行、承認 SHA、paused=1、hash 一致、applies=1、grants=0 で完了。[D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) 内で bootstrap 条件、登録、revision、監査を一括処理する。応答不明時は再照会。失敗時に行を消したり revision を戻したりしない。同じ版の再送は重複作成しない。新 SHA でも内容が同じなら元の登録を表示し revision は更新しない。変更・削除・再登録は未対応で拒否する。

## 停止・復旧と次のゲート

異常時は workers.dev を閉じ、Access と停止状態を維持。旧版の安全性と DB 互換性確認・承認後に上の昇格コマンドで旧 ID を指定する。DB は戻らない。原則は追加スキーマを残して前進修正。破損時のみ全書込停止・別承認後に Time Travel の restore --bookmark を検討。後続データの消失と失効済みセッション復活の危険があるため、再開前にセッションと認証試行を破棄し、grant 不在、停止、migration 履歴、監査を再検証する。

[Workers Free の CPU](https://developers.cloudflare.com/workers/platform/limits/) は 10 ms。[D1 制限](https://developers.cloudflare.com/d1/platform/limits/) に対し 3 文書・6 文の固定 batch、手動照会のみ。実測は本人環境で要確認。上限超過なら停止。外部機械用には別の入口、プロバイダー検証、個別の短命資格情報・即時失効、書込時の権限世代と lease の照合、濫用制限と監査試験が必要。今回の Access ポリシーを広げない。MCP や外部製品との接続は未実装。
