# Sandbox の運用

**現行試験は完了。** 2027 年 1 月 2 日 21:36 JST に所有者が成果を承認した。承認後の停止・失効は以下で確認する。完了したタスクに対して再発行、再登録、migration、再デプロイを繰り返さない。

| 対象 | 固定値 |
|---|---|
| 実行コード | [9584ccb2dc88e2aae4fc29a466d90c69985928ac](https://github.com/TakiTake/orqst8/pull/19) |
| 登録済み GitOps revision | `b91ae9c5b299392557631cddf274651c5fcddeae`。コードの SHA に書き換えない |
| 専用 D1 | orqst8-sandbox-trial-2、0001〜0005 適用済み。旧 DB と本番 DB は使用禁止 |
| Owner / Agent | orqst8-sandbox / orqst8-sandbox-agent の [trial Preview](https://developers.cloudflare.com/workers/previews/) のみ。通常ルートは閉鎖 |

各親の [Access All traffic](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) を維持する。Owner は本人限定、Agent は別アプリの [Service Auth](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) のみ。両者の AUD、主体、ホストを分離し、署名付き JWT と D1 の許可を照合する。Preview の Base に意図しない binding や Secret があれば停止する。合成データ限定。自動 Preview Builds と本番の Version URLs は使わない。

## 現在の状態を読む

所有者の Cloud Shell で、準備済みの作業ツリーと [cf](https://developers.cloudflare.com/cf/get-started/) 1.4.0 の専用プロファイル orq-trial を使う。別の API トークンを環境変数に設定しない。アカウントを照合できない場合は中止。設定・端末出力・秘密値を共有しない。

```bash
set +x
code19=9584ccb2dc88e2aae4fc29a466d90c69985928ac
read -rsp 'Sandbox account ID: ' CLOUDFLARE_ACCOUNT_ID
echo
export CLOUDFLARE_ACCOUNT_ID
(
 set -eu
 cd "$HOME/orq-window"
 test "$(git rev-parse HEAD)" = "$code19"
 scripts/sandbox-cf/node_modules/.bin/cf --version
 node scripts/sandbox-cf/window.mjs status "$code19"
)
```

認証期限切れの場合だけ次を実行し、上の確認をやり直す。

```bash
cd "$HOME/orq-window" && scripts/sandbox-cf/node_modules/.bin/cf auth login --profile orq-trial --device --no-browser
```

表示順は paused / revoked / expired / requests / status / version。完了時は succeeded、version 5、requests は正の値。**paused=1 かつ（revoked=1 または expired=1）**を確認する。期限切れだけでは停止にならない。

## 停止と後片付け

未停止または有効な許可が残っていたら Owner 画面の「停止・失効」。画面を使えない場合は同じシェルで本人が次を実行する。期限切れの行は revoked=0 のままでも無効。

```bash
(
 set -eu
 cd "$HOME/orq-window"
 node scripts/sandbox-cf/window.mjs pause "$code19"
 node scripts/sandbox-cf/window.mjs status "$code19"
)
```

停止を再確認し、試験専用 Service Token を失効・削除する。異常時は Access を閉じ、許可・監査履歴を保存して前進修正する。0005 以降は旧コードに戻さない。

## 未使用のまま時間切れになった場合だけ

**完了済みの環境では実行しない。** 同じ合成タスクが queued / version 1 / attempt 0 で停止中、前の許可が失効または期限切れ、全履歴が requests=0 で変更なしの場合に限る。許可は所有者が毎回別 ID で発行し、最長 600 秒、最大 24 要求。応答不明なら再送せず状態を確認する。

同じシェルで次を実行。専用 label、Client ID、Secret は非表示で入力する。認証後も不正な POST で止まり D1 に書き込まない。ANONYMOUS_403_NON_JSON と SERVICE_400_JSON、Access ログの対象と許可判定を照合する。

```bash
cd "$HOME/orq-window" && npm run sandbox:preflight
```

```bash
cd "$HOME/orq-window" && npm run sandbox:agent
```

1. アカウント label と専用 Client ID を入力し、**Client Secret の入力待ちで止める**。
2. 新しいプライベートウィンドウで Owner trial に本人ログイン。旧画面は使わない。登録 SHA が #18 のまま、paused=1、対象が ORQ-DEMO-1 / queued / version 1、以前の requests=0 を確認。再登録しない。
3. 「新しい許可を10分間発行」を一回押す。新しい番号・残り時間を確認し「再開」。発行と同じ秒の JWT も拒否するため、2 秒以上待ってから CLI に Secret を入力する。本人 JWT の期限も独立している。
4. CLI の 5 件の OK → Owner 更新 → 成果を確認 → 承認 → succeeded / version 5 → 直ちに「停止・失効」。画面操作できない場合は上記の pause を実行。status で paused=1 と失効を確認し、試験用 Service Token を失効・削除する。

## 構築・復旧の境界

新規環境を cf だけで初期構築する手順は未検証。[既存環境の移行記録](https://github.com/TakiTake/orqst8/blob/9584ccb2dc88e2aae4fc29a466d90c69985928ac/docs/sandbox-reissue.md) は旧設定と未使用の許可を前提とする。新規導入や完了済み DB の再利用には使えない。現在のヘルパーも元の作業ツリーとの一致を検査する。欠落時は照合を外さず、本人の保護済みコピーから復旧する。check と deploy-trials は移行時専用で、後続の許可発行後は拒否される。

[cf のビルド](https://developers.cloudflare.com/cf/projects/) は内部で Wrangler のバンドラーを使う。[Preview deploy](https://developers.cloudflare.com/api/tooling/previews/deploy/) は検証済み Build Output と trial 名を指定する。dry-run は引数のみを確認する。所有者が実環境で両 Preview の更新、事前検査、未使用許可の再発行、inbox → claim → start → message → submit → 承認を確認した範囲に限る。
