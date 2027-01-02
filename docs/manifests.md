# Declarative manifests

以下は設計上の要件。現行の適用範囲は [GitOps](gitops.md) の合成デモ 3 文書に限定する。

## API
`apiVersion: agents.example.io/v1alpha1` は本プロジェクト内の仮名前空間。Agent、Project、AccessPolicyを採用し、各ファイル1リソース。名前は小文字DNS-label型の安定ID（1–63文字）、変更は新規主体として扱う。本番では固有ドメインを決める。

- [Agent Schema](../schemas/agent.schema.json) / [Agent examples](../manifests/agents/)
- [Project Schema](../schemas/project.schema.json) / [Project example](../manifests/projects/default.yaml)
- [AccessPolicy Schema](../schemas/access-policy.schema.json) / [Policy example](../manifests/policies/default.yaml)

## Agent fields

| Path | 意味 |
|---|---|
| metadata.name | 不変の内部Agent ID |
| spec.provider / displayName | 表示およびベンダー分類（認証の根拠ではない） |
| spec.enabled | desired state。falseなら新規認可禁止 |
| spec.communication.adapter | mcp / rest / a2a / alp / mock |
| spec.communication.mode | pull / push / manual。能力の希望値であり保証ではない |
| spec.communication.endpointRef | push接続先の非秘密の管理ID、URL自体を無検証で入力させない |
| spec.identity.principal | agent:<metadata.name>。認証サーバーが接続と結び付ける |
| spec.identity.authentication.type | oauth2 / api-token / client-credentials / mock |
| spec.identity.authentication.credentialRef | 非秘密の参照ID、動的なgrantやtokenではない |
| spec.capabilities | 能力の宣言。権限ではない |
| spec.limits | maxConcurrentTasks、maxDelegationDepth |
| spec.integrationStatus | unverified / verified / mock（人間の確認結果をGitに記録） |

実際の通信能力は接続PoC結果をD1に記録する。enabled:trueかつverifiedでも、適合する有効grant、実測能力、release gateがなければ運用不能。mockはローカル/test専用。

## Project / AccessPolicy

Project.membersはAgent IDのallowlist、classificationはpublic/personal/internal/restricted。MVPはpublic/personalのみ実行可。restricted/internalの外部送信を拒否する。Project limitsは全員の上限。AccessPolicyはproject別role定義・binding、明示allowのみ。役割・権限はAgent Manifestに二重定義しない。

## Validation

1. YAML safe parsing。duplicate keys、未知フィールド、alias/anchor、複数doc、過大ファイルを拒否。
2. JSON Schema Draft 2020-12で型、列挙値、長さ、条件を検証。
3. 全snapshotを横断して重複ID、principal一致、参照先、project membership、role existence、protocol/auth/mode互換性を確認。
4. enabled=true の外部Agentはverified必須、pushはendpointRef・検証済みdispatch必須。mockはprod拒否。
5. 新たな権限付与、adapter/credentialRef変更、許可データ分類の拡大は人間レビューと再認可を要求。scope削除は即時反映。
6. GitHub CI secret scanningに加え、サーバー側でも厳密に検証。Manifestは秘密値・任意URL・実行コードを保持しない。

Schemaのみで確認できないルール（稼働中taskとの互換性、実測、grant状態）はReconcilerが強制する。サンプル検証スクリプトは静的検証の参考実装で、デプロイ用の認可サービスではない。
