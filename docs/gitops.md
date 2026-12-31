# GitOps reconciliation

## Pipeline

```mermaid
flowchart TD
  PR[PR to main] --> V[Validate strict YAML, schema, refs, secret scan]
  V --> D[Show desired-state diff and permission changes]
  D --> A[Owner review / protected branch]
  A --> B[Build canonical snapshot + hash + commit SHA]
  B --> P[Authenticated publish to reconciler]
  P --> C{Validate and compare revision}
  C -->|Same| N[No-op]
  C -->|New approved head| T[Atomic apply or activate generation]
  C -->|Stale or invalid| R[Reject & retain active revision]
  T --> Q[Revoke / drain / connect as required]
  Q --> S[Report observed state and applied SHA]
  S --> L[Scheduled drift check]
```

Use GitHub Actions for PR CI and owner-approved main deployment. Pin actions by commit, restrict permissions, run schema/YAML validation for PRs without secrets, only trusted main environment can publish. Do not run PR code with production credentials. Apply bundles carry repository, branch, commit SHA, content hash, schemaVersion and deployment generation. Trusted job uses scoped publish credential, HTTPS, nonce/replay protection, expected active revision. Do not expose this route in agent adapters. Deployment secrets never appear in snapshot.

## Reconcile algorithm

1. Read and validate **entire** managed snapshot, not event diff. Canonicalize deterministic ordering/serialization, verify content hash, expected repo/ref, publish authentication. If GitHub cannot be verified or head is unknown, keep last good config, do not treat as empty.
2. Acquire serialization via D1 conditional transaction or dedicated DO if needed. Confirm incoming SHA is intended trusted main head; stale run cannot override newer head. GitHub workflow concurrency plus server CAS on active generation; no relying on arrival order or timestamp.
3. Compute create/update/delete diff. Validate schema, membership, principal and policy references, supported adapter registry and environment restrictions. Permission diff includes reductions and increases.
4. Within transaction stage next config generation, update enabled/permission state and security epoch; CAS active generation. Record audit/revision/outbox in same commit. Use bounded prepared D1 batches; if larger, stage inactive rows then atomically switch pointer. Readers use active generation consistently.
5. New agents are disconnected until owner enrollment. Adapter/auth changes mark connection needs_reauth and fence old leases. Permission reduction/removal blocks immediately; revoke old grants via outbox retry; existing tasks held/cancelled. Added scopes do not automatically expand existing grant.
6. Removed agents get tombstones; keep audit and identity IDs non-reusable. Explicit owner review before destructive mass removals. No automatic deletion from parse failure/partial fetch.
7. Publish applied SHA, hash, observedGeneration, lastSuccessfulAt, conditions and per-Agent connection status. Same SHA/hash replay is no-op; same SHA/different hash is conflict.
8. Periodic (e.g. hourly) compare Git trusted head/hash vs applied generation; report drift or request authorized republish. If no dedicated GitHub App/reader yet, scheduled GitHub Actions sends same snapshot. Daily drift alert to owner, preserve last good on failure.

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

Wrangler version config is Git-managed; secret bindings are names only. Use separate local/dev/prod D1 and OAuth issuer/storage. Schema migration additive first, app deploy second, reconcile config third; destructive migration only after backup and verification. Rollback code may not be compatible with new DB, so maintain migration compatibility. OAuth redirect and issuer URLs stable; any change forces re-enrollment. Terraform optional for account-level resources; avoid co-owning the same resource with Wrangler.

## Tests

Reject stale publish, missing manifest, unauthorized branch, wrong hash, two concurrent revisions, invalid reference, accidental mass deletion. Simulate failure before/after active-generation switch, retries of revoke, GitHub outage, new permissions without consent, kill switch through rollback. Verify no config partially applied, no stale grant resurrected.
