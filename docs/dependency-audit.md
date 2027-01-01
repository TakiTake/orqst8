# 初回候補の依存監査（基準 main b747d58）

Node 24.22.1、npm 11.19.1、Linux で `npm ci --include=dev`、`npm audit --json`、`npm audit --omit=dev --json` と `npm ls --all` を確認。全体は moderate 1 / high 5 / critical 2 の **8 パッケージ**。親に集約された指摘を含み、重複を除いた GHSA は下記 34 件。公開 DB は変化する。旧版の本番依存だけでは 0 件。

- [Wrangler の dry-run](https://developers.cloudflare.com/workers/wrangler/bundling/) の出力マップには hono と oauth4webapi、Vite のローカル検査用マップには react、react-dom、scheduler のみ。これらの lock エントリは不変。監査対象の開発パッケージは本番配信物に見当たらない。Cloudflare 管理の実行基盤自体やバイナリ内部は npm audit の保証外。
- Critical の tinypool 1.1.1 と親 vitest 3.2.7 は、汚染されたプロトタイプの影響下でテスト用ワーカーを起動する場合が問題。@vitest/mocker 3.2.7 は開発サーバーの WebSocket が到達可能な場合に注意。CI は vitest run、通常の候補作成はテストサーバーを公開しない。Vitest 4.1.12 で mocker を更新し tinypool を除去。Wrangler 配下の workers-utils の optional peer も満たす。
- [ローカル用 Miniflare](https://developers.cloudflare.com/workers/testing/miniflare/) 4.20260730.0 の sharp 0.35.2（信頼できない HEIF/SVG 処理）、undici 7.28.0（HTTP キャッシュ・再試行・圧縮・TLS 設定・WebSocket 等、条件は個別）、ws 8.21.0（信頼できない通信相手による可用性低下）をそれぞれ 0.35.5、7.30.1、8.23.4 に限定更新。Wrangler 4.177.0 → Miniflare 5.20261217.1 側の該当は ws 8.23.1。両親の high は間接依存。5 系への直接移行はテスト用 API が異なる。上流で修正が入ったら overrides を再評価する。
- **残る注意点**。[Wrangler の配布物](https://registry.npmjs.org/wrangler/4.177.0) の wrangler-dist/cli.js にも [ws 8.23.1](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.177.0/pnpm-lock.yaml) が埋め込まれ、npm overrides の対象外。該当は下記 ws のうち 8.23.2、8.23.4 修正分。CLI の dev、tail、デバッガー等を外部に開かない。通常の versions upload と versions secret put は HTTP API を使い、ここで外部 WebSocket 入力を処理する根拠は確認できていない。該当機能を使う前に上流更新を確認する。
- [npm のスクリプト管理](https://docs.npmjs.com/cli/v11/commands/npm-install-scripts/) と [strict-allow-scripts](https://docs.npmjs.com/cli/v11/using-npm/config/#strict-allow-scripts)。旧設定の実測では警告後も esbuild 0.28.2 と workerd 1.20260730.1 / 1.20261217.1 の postinstall が実行された。警告自体は侵害を示さない。実行時はビルド権限に触れ得る。ここでは実行を明示的に拒否し、同梱のプラットフォーム別 optional 依存を使用。macOS 限定の fsevents も拒否（実機未検証）。新規の未審査スクリプトはエラーにする。optional 依存を省かない。ビルド・テスト自体も依存コードを実行するため、実 Secret を CI や Builds に渡さない。

## 判断

現 main の空設定・非公開の候補 A は [手順 3](owner-first-login.md) の条件を満たす場合に限り動作確認可能。未承認のブランチが本番ビルド権限を使えるなら停止。**実 Secret 前**に更新をレビューしてマージ後の main で両監査・テスト・候補作成をやり直し、新 SHA と版 ID を再照合する。以前の候補や PR ビルドは昇格不可。公開には既存の排他、Access、ログ、手動承認の条件も維持する。

## GitHub Advisory Database 一覧（旧 lock、影響範囲ごと）

- @vitest/mocker `>=2.1.0 <4.1.11` [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9)
- @vitest/mocker `>=2.1.0-beta.7 <4.1.12` [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8)
- sharp `<0.35.4` [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c)
- sharp `<0.35.5` [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)
- tinypool `<=2.1.0` [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3)
- tinypool `<2.1.2` [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr)
- undici `>=7.0.0 <7.29.0` [GHSA-8xcm-r25x-g524](https://github.com/advisories/GHSA-8xcm-r25x-g524), [GHSA-4cwx-7wf7-3272](https://github.com/advisories/GHSA-4cwx-7wf7-3272), [GHSA-m8rv-5g2x-5cg5](https://github.com/advisories/GHSA-m8rv-5g2x-5cg5), [GHSA-jr45-8vmc-qm54](https://github.com/advisories/GHSA-jr45-8vmc-qm54), [GHSA-v3r7-h72x-cjcm](https://github.com/advisories/GHSA-v3r7-h72x-cjcm)
- undici `>=7.28.0 <7.29.1` [GHSA-3wwx-pv8p-q78v](https://github.com/advisories/GHSA-3wwx-pv8p-q78v)
- undici `>=7.11.0 <7.29.1` [GHSA-pmjh-fq2x-6v4x](https://github.com/advisories/GHSA-pmjh-fq2x-6v4x)
- undici `>=7.0.0 <7.29.1` [GHSA-r53p-7pc4-xj5r](https://github.com/advisories/GHSA-r53p-7pc4-xj5r), [GHSA-rfgv-xxqx-mfg5](https://github.com/advisories/GHSA-rfgv-xxqx-mfg5), [GHSA-2jfj-6hjv-fm6j](https://github.com/advisories/GHSA-2jfj-6hjv-fm6j), [GHSA-8436-99hf-9mmv](https://github.com/advisories/GHSA-8436-99hf-9mmv), [GHSA-rx4f-c7p8-82vq](https://github.com/advisories/GHSA-rx4f-c7p8-82vq)
- undici `>=7.15.0 <7.29.1` [GHSA-3xpg-4rpp-hhhm](https://github.com/advisories/GHSA-3xpg-4rpp-hhhm)
- undici `>=7.1.0 <7.29.1` [GHSA-2gqq-gqf2-x968](https://github.com/advisories/GHSA-2gqq-gqf2-x968)
- undici `>=7.24.1 <7.29.1` [GHSA-w293-vg96-wgc3](https://github.com/advisories/GHSA-w293-vg96-wgc3)
- undici `>=7.0.0 <7.30.1` [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685), [GHSA-4w7w-5xrc-9h26](https://github.com/advisories/GHSA-4w7w-5xrc-9h26), [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx), [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm), [GHSA-9fm3-97px-rjf6](https://github.com/advisories/GHSA-9fm3-97px-rjf6)
- undici `>=7.15.0 <7.30.1` [GHSA-f72v-6w45-q472](https://github.com/advisories/GHSA-f72v-6w45-q472), [GHSA-55wc-3pg8-jfw6](https://github.com/advisories/GHSA-55wc-3pg8-jfw6)
- undici `>=7.18.0 <7.30.1` [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c)
- ws `>=8.0.0 <8.23.0` [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
- ws `>=8.0.0 <8.23.2` [GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234), [GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr)
- ws `>=8.0.0 <8.23.4` [GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w), [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525)
