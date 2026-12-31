# Protocol adapter contract

実行時の共通モデルは [TypeScript contract](../contracts/protocol.ts)。通信プロトコルと起動機能を分離する。CoreはHTTP、SDK、OAuth、ベンダー名に依存しない。

## Ports

- Inbound: Adapterが認証されたconnectionを解決し、入力をCanonical Commandへ変換する。Coreが共通認可・validation・state transitionを行う。
- Outbound: push可能なAdapterだけが dispatch、deliver、cancel を実装。非対応時はunsupportedを返し、Coreはinboxに残す。
- Pull: CoreからAgent宛てinboxを取得する。pollingはAgent側が実行できる場合のみ。接続があるだけで自動起動や常時実行を保証しない。
- Capability negotiation: desiredとverifiedの積集合をeffectiveとし、未対応をUIに表示。transport versionはconnectionに保存し、未知の版は拒否。

## Mapping

| Canonical operation | MCP | REST | A2A (future) | ALP (future) |
|---|---|---|---|---|
| identity | whoami tool | GET /v1/me | Auth principal (not Agent Card alone) | broker-authenticated identity |
| read inbox | inbox_list tool | GET /v1/inbox | Core inbox via complementary interface | typed inbox via broker |
| claim | task_claim | POST /v1/tasks/:id/claim | local claim + map external task | mediated request; custom mapping |
| start / heartbeat | task_start / task_heartbeat | POST action | adapter-specific state mapping | not necessarily native |
| submit result | task_submit | POST action | Artifact / Task update | permitted typed response |
| send message | message_send | POST /v1/messages | Message | typed broker message |
| review | review_submit | POST action | mapped message | mapped response |
| dispatch | not inherent | only if documented endpoint | native task request if verified | broker delivery, not proof of execution |
| cancel | task_cancel (owner/authorized) | POST action | cancellation if supported | negotiated semantic |

MCPはServer→Clientのモデル起動を標準で保証しない。A2AのAgent Cardは能力発見であり認証ではない。ALPは人間のHome Broker間のポリシー制御を含む別の仕様。本製品の直接接続MCP/RESTをALP準拠とは呼ばない。ALP v0.1は将来実験し、型付きメッセージ/同意/監査/相互Broker要件の適合を別途検証する。

## MCP tools (MVP)

whoami, inbox_list, task_claim, task_start, task_heartbeat, task_submit, task_fail, message_send, review_submit。別途 task_create / task_assign は許可roleに限定。すべての書き込みはidempotency key必須、状態変更はexpectedVersion + leaseId（必要な場合）。一覧はカーソル型、最大20件、project membershipでフィルタ。ツール説明の文言を論理認可に使わない。Streamable HTTPと認証discoveryを採用し、使用SDKの対応版・旧版との相互運用をPoCで固定する。

## Delivery and switching

1. Core commits event + outbox record. Dispatcher claims it, sends only when policy and effective capabilities permit, records receipt.
2. HTTP timeout時は不明状態を記録し、相手のidempotency/status照会で確認する。非冪等な外部操作は自動再送しない。
3. Adapter version pinning、connectionId と external task ID mapping を保持。新旧Adapterをshadow testし、writeの二重送信はしない。
4. Git PRでadapter変更。新規dispatchをdrain、未完taskを完了/明示再queueし、旧leaseを失効。再認可とcapability test後に接続を切替。
5. Rollbackは旧Adapterがなお接続可能か再確認し、新しいgrantを勝手に復活させない。Core Task IDと履歴は不変。

## Contract tests

- 全Adapterで同じCanonical Commandに正規化、未知operationは拒否。
- 不正なactor spoof、別project、期限切れlease、重複key/異payload、過大入力を拒否。
- Pull-onlyでdispatchを呼んでも成功を偽装しない。
- A2Aのexternal ID mapping collision、ALP未対応operationを検知。
- Migration中の重複送信・遅延結果を隔離。
