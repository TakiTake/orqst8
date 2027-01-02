# GitOps reconciliation

Implemented scope: [one owner-approved bootstrap registration](cloudflare-delivery.md). The broader publisher, updates, removal and reconciliation below are future design.

## 変更をレビューする

制限は public、同時 1 件、日次 5 件、委任なし。developer は担当作業・成果・メッセージに限定。verified は合成試験に限定。ほかの Agent は無効で、既存サンプル群は投影しない。正本は manifests 以下の YAML。認証情報を入れない。変更時は Python で tests/requirements.txt を導入し、次を実行する。

```sh
python scripts/build-snapshot.py --demo > /tmp/orq-demo.json && cp /tmp/orq-demo.json demo.snapshot.json
git diff -- manifests demo.snapshot.json
```

CI は全件の schema・参照を検査し生成物と比較。[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) は main と checkout の SHA 一致、全 YAML のパス・バイトハッシュ、対象 3 文書の正規化 SHA-256 を検査し [define](https://developers.cloudflare.com/workers/wrangler/configuration/#define) で同梱する。Git が使えない場合や SHA 不明なら停止。手元の通常の dry-run は同梱なし。実行時も内容と許可範囲を再検査する。適用 API が受け取るのは比較値のみ。任意の文書を送れない。

## Target pipeline

```mermaid
flowchart TD
  PR[PR to main] --> V[Validate strict YAML, schema, refs, secret scan]
  V --> D[Show desired-state diff and permission changes]
  D --> A[Owner review / protected branch]
  A --> CF[Cloudflare Workers Builds / main]
  CF --> B[Build canonical snapshot + hash + commit SHA]
  B --> U[Upload Worker version]
  U --> RLS[Owner approval / Cloudflare promotion]
  RLS --> P[Authenticated publish to reconciler]
  P --> C{Validate and compare revision}
  C -->|Same| N[No-op]
  C -->|New approved head| T[Atomic apply or activate generation]
  C -->|Stale or invalid| R[Reject & retain active revision]
  T --> Q[Revoke / drain / connect as required]
  Q --> S[Report observed state and applied SHA]
  S --> L[Scheduled drift check]
```

GitHub Actions is CI only (schema/YAML validation, snapshot comparison, tests, no production credentials). Cloudflare Workers Builds connects directly to protected main and owns delivery: build the candidate, upload a version, and promote it only after owner approval. Manifest apply is a separate authenticated operations step after promotion, not a side effect of candidate upload. See [Cloudflare delivery](cloudflare-delivery.md). Apply bundles carry repository, branch, commit SHA, content hash, schemaVersion and deployment generation. Verify the reviewed current main SHA, active Worker version and expected active revision before accepting scoped Cloudflare-side publish credentials; GitHub Actions never holds these credentials. Use HTTPS, nonce/replay protection and CAS; never expose this route in agent adapters or include secrets in a snapshot.

## Reconcile algorithm

1. Read and validate **entire** managed snapshot, not event diff. Canonicalize deterministic ordering/serialization, verify content hash, expected repo/ref, publish authentication. If GitHub cannot be verified or head is unknown, keep last good config, do not treat as empty.
2. Acquire serialization via D1 conditional transaction or dedicated DO if needed. Confirm incoming SHA is intended trusted main head; stale run cannot override newer head. Cloudflare-side publisher serialization plus server CAS on active generation; no relying on arrival order or timestamp.
3. Compute create/update/delete diff. Validate schema, membership, principal and policy references, supported adapter registry and environment restrictions. Permission diff includes reductions and increases.
4. Within transaction stage next config generation, update enabled/permission state and security epoch; CAS active generation. Record audit/revision/outbox in same commit. Use bounded prepared D1 batches; if larger, stage inactive rows then atomically switch pointer. Readers use active generation consistently.
5. New agents are disconnected until owner enrollment. Adapter/auth changes mark connection needs_reauth and fence old leases. Permission reduction/removal blocks immediately; revoke old grants via outbox retry; existing tasks held/cancelled. Added scopes do not automatically expand existing grant.
6. Removed agents get tombstones; keep audit and identity IDs non-reusable. Explicit owner review before destructive mass removals. No automatic deletion from parse failure/partial fetch.
7. Publish applied SHA, hash, observedGeneration, lastSuccessfulAt, conditions and per-Agent connection status. Same SHA/hash replay is no-op; same SHA/different hash is conflict.
8. Periodic (e.g. hourly) compare Git trusted head/hash vs applied generation; report drift or request authorized republish. A Cloudflare Cron Trigger with scoped read-only GitHub access can compare desired head to the applied revision; until the reader is implemented, check manually and never infer deletions from missing input. No scheduled GitHub Actions publish job. Daily drift alert to owner, preserve last good on failure.

## Update lifecycle

| Change | Result |
|---|---|
| display name or capability | update desired state; verified capabilities unchanged until test |
| lower limits, permissions removed | immediate deny excess / new claims; hold active work where necessary |
| increased scope | review and reconsent; intersection remains limited |
| enabled:false / removal | disable connection immediately; revoke credentials asynchronously; fence |
| adapter/mode/credential change | quiesce, revoke old connection, test new, re-enroll |
| rollback commit | new reviewed commit with previous desired values; no revival of revoked grants |

Emergency stop/deny override is runtime security state and wins over Git. Clear only by owner after incident review. UI must show both desired config and effective state. All non-emergency config changes are PRs; never sync runtime edits back to Git automatically.

## Deployment and migration

Wrangler version config is Git-managed; Cloudflare Workers Builds settings are managed via the Cloudflare dashboard (or Builds API) separately. Secret bindings are names only. Use separate local/dev/prod D1 and OAuth issuer/storage. Schema migration additive first, app deploy second, reconcile config third; destructive migration only after backup and verification. Rollback code may not be compatible with new DB, so maintain migration compatibility. OAuth redirect and issuer URLs stable; any change forces re-enrollment. Terraform optional for account-level resources; avoid co-owning the same resource with Wrangler.

## Tests

Reject stale publish, missing manifest, unauthorized branch, wrong hash, two concurrent revisions, invalid reference, accidental mass deletion. Simulate failure before/after active-generation switch, retries of revoke, GitHub outage, new permissions without consent, kill switch through rollback. Verify no config partially applied, no stale grant resurrected.
