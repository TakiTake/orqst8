# #16 で NO_CONTEXT が出た場合

#15 の Cloud Shell ディレクトリから開始。各ブロックは同じ元ディレクトリで貼り付ける。元の .sandbox と checkout をそのまま復帰用に残す。対象は Owner と Agent の **trial Preview のみ**。本番、親の設定、Access ポリシー、DB、Secret は変更しない。

## 1. オフラインで再ピン

#16 の診断版を[元に戻し](owner-preview-probe.md#4-結果にかかわらず-15-へ復帰)、bootstrap・paused=1、未登録、grant なし、両 trial の個別 Access 保護と匿名拒否を確認してから進む。setup、migration、INSERT は繰り返さない。この修正 PR のレビュー済み head SHA 40 桁を GitHub で確認し、CI 成功後に入力する。途中で失敗したら次のブロックを実行しない。

```bash
(
 set -eu
 old=$PWD
 test "$(git rev-parse HEAD)" = 0f0ae1e9291b426d718f59205e2478ffbc4f2b3a
 test -z "$(git status --porcelain)"
 read -rp 'Reviewed JWT fix SHA: ' pin
 [[ "$pin" =~ ^[0-9a-f]{40}$ ]]
 git fetch origin refs/heads/fix/sandbox-jwt
 test "$(git rev-parse FETCH_HEAD)" = "$pin"
 git worktree add --detach ../orq-jwt-trial "$pin"
 cd ../orq-jwt-trial
 npm ci --include=dev
 node scripts/repin-sandbox.mjs prepare "$old" "$pin"
)
```

PIN_OK と承認 SHA の一致が条件。元の owner.json と agent.json は preview_urls=true、workers_dev=false を前提にしている。3 設定の DB 名・ID 一致、ホスト、別 AUD、元の snapshot と SHA、保護設定を検査。新しい作業ツリーに .sandbox/before を作り 3 ファイルをバックアップする。新しい owner.json の変更は ORQ_DESIRED 内の SHA のみ。agent.json はバイト単位で同一。元の手入力値の正しさやクラウド上の稼働状況はオフラインでは判断できない。

## 2. 先に Owner の署名だけ検証

本人承認後に実行。生成から 15 分だけ診断可能。DB・Secret は付けず、Owner trial を一時的に置換する。通常の親 deploy は不要。

```bash
(
 set -eu
 old=$PWD
 cd ../orq-jwt-trial
 node scripts/repin-sandbox.mjs probe "$old" "$(git rev-parse HEAD)"
 export WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false
 ./node_modules/.bin/wrangler preview --config .sandbox/probe.json --name trial --ignore-base-config >/dev/null 2>&1
 echo PROBE_UPLOADED
)
```

PROBE_UPLOADED の後、パンくずで Owner の trial を確認。匿名拒否を確かめ、新しいプライベートウィンドウで本人認証し、同じ trial のルートを開く。**OWNER_PROBE VERIFIED_JWT_NO_CONTEXT または OWNER_PROBE VERIFIED のときだけ**次へ進む。それ以外は[固定コード表](owner-preview-probe.md)を確認して手順 4 へ。共有は固定コードだけ。診断版は自動復帰しない。

## 3. 本人が両 Preview 更新を承認したら

```bash
(
 set -eu
 old=$PWD
 cd ../orq-jwt-trial
 node scripts/repin-sandbox.mjs check "$old" "$(git rev-parse HEAD)"
 export WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false
 for role in owner agent; do
   ./node_modules/.bin/wrangler preview --config ".sandbox/$role.json" --name trial --ignore-base-config >/dev/null 2>&1
   echo "$role UPDATED"
 done
)
```

両方の UPDATED、両 Preview の匿名拒否、Owner 画面の新 SHA、元の contentHash、bootstrap、paused=1 を確認。途中失敗は手順 4 へ。登録前に本人が再承認し、[元のタスク試験手順 5](sandbox-preview.md#5-iphone-で-1-件だけ往復)へ。入力は新 SHA。CLI は元ディレクトリから `(cd ../orq-jwt-trial && npm run sandbox:agent)`。Secret は専用の非表示入力のみ。

## 4. 中断・復帰

登録前に限り、下記で元の #15 に戻す。診断だけなら Owner のみ更新する。Agent の更新も試みた場合は復帰時の質問に yes を入力。#15 では元の空 403 に戻り得る。**登録後は SHA を巻き戻さない**。登録・許可の有無が不明なら試験を停止し、[停止と失効](sandbox-preview.md#6-中止削除)を優先する。DB は初期化しない。

```bash
(
 set -eu
 old=$PWD
 (cd ../orq-jwt-trial && node scripts/repin-sandbox.mjs check "$old" "$(git rev-parse HEAD)")
 read -rp 'Agent update attempted? yes/no: ' answer
 [[ "$answer" = yes || "$answer" = no ]]
 export WRANGLER_WRITE_LOGS=false WRANGLER_SEND_METRICS=false
 for role in owner agent; do
   if [[ "$role" = agent && "$answer" = no ]]; then continue; fi
   ./node_modules/.bin/wrangler preview --config ".sandbox/$role.json" --name trial --ignore-base-config >/dev/null 2>&1
   echo "$role RESTORED"
 done
)
```

各 RESTORED と trial の更新、匿名拒否を確認。復帰失敗時は Access を維持し、診断の期限後も登録操作をしない。終了時は新しい作業ツリーの設定コピーも非公開のまま破棄する。

## 根拠と境界

- 今回の #16 の NO_CONTEXT は署名ヘッダー受信のみを示す。[Workers Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) では ctx.access が欠ける場合がある。今回の原因は未確定。外側の個別 Access は常に必要で、Worker 単体でポリシーの設定状態を証明できない。
- [Cloudflare の JWT 検証手順](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) に従い、常に固定 issuer の公式 JWKS で RS256 署名、issuer、単一 AUD、exp、iat、発行後 600 秒以内、app と主体を検証。ctx.access があれば AUD 不一致でも拒否。本人は非空 sub と完全一致 email ハッシュ、Agent は空 sub と別 AUD、Client ID に紐づく D1 許可が必須。有効な署名済み JWT の漏洩は再送リスクになるため、ヘッダーを表示・転記しない。
- この環境では Owner 親だけに closed.js（常時 403、workers_dev=false、preview_urls=true、DB・Secret なし）を通常 deploy した直後、匿名 404 が 302 に回復した。[公式の必須条件ではない](https://developers.cloudflare.com/workers/previews/get-started/)。今回は再実行しない。Agent 側も実際の拒否と経路を個別確認する。
