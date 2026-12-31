# Local MVP: first vertical slice

## Implemented

- Hono Worker / React dashboard / SQLite-compatible D1 migration; local-only by default.
- Distinct randomly generated development tokens mapped to fixed local identities. Bearer authenticated API, public synthetic projects only for agents, membership and current role checks.
- Owner creates tasks; assigned mock claims with a bounded lease, starts, heartbeats, submits results for review, retries/fails. Separate reviewer or owner approves/requeues. Owner cancels.
- Conditional SQL versions guard concurrent updates; D1 triggers commit durable idempotency receipts and audit rows in the same statement as a task/message write. Exact replay returns original receipt and changed payload conflicts.
- Project daily and active concurrency limits, pause blocks new mutating operations except owner cancellation. Local project inbox and direct messages.
- Manifest schema and cross-reference validation plus deterministic snapshot hash generation. Local fixture is **not** a production snapshot or GitOps reconciliation.

## Development and production boundary

This is a local development slice, not a deployable production control plane. Wrangler has no public routes and uses a placeholder D1 ID. The Worker rejects non-local hostnames and non-local environments. Run only on loopback. Local token auth is NOT OAuth, owner SSO, token enrollment, grant revocation, or a production-grade authentication mechanism. No third-party connector, cloud account, or payment is used. Never enter real project data or real provider credentials. Do not deploy this config or expose its local port.

The command transport is a limited JSON/HTTP draft, not yet the full versioned protocol contract in contracts/protocol.ts. Results are inline text; immutable artifact registry, delegation, assignment, approval workflow, outbox and provider adapters are not implemented. Expired tasks may be reclaimed before their third attempt; exhausted expired tasks require owner cancellation pending an expiry sweep. Pause does not revoke already issued local receipts; mutations remain blocked. The local fixture is static; no remote snapshot activation, stale-generation check, drift control, or grant fencing on config update exists. No real provider has been verified or enabled.

## Next acceptance gates

1. Implement full snapshot validation, trusted publish and compare-and-swap activation; keep active grants fenced after removals. Add stale/invalid/concurrent apply tests.
2. Use approved IdP/Workers OAuth Provider with separate resource/authorization boundary, secure consent and per-agent grants. Add connection revocation and expiry tests.
3. Complete canonical protocol adapter and artifact, delegation, expiry sweep, pagination, audit retention/usage budget; test against Cloudflare free plan after owner approves deployment.
4. Test documented provider connectivity with independently authenticated principals; keep unverified providers disabled. No claim that Dot/Muse/Grok/Duet can connect until tested.


Delivery ownership: GitHub Actions only validates; production delivery will be configured in Cloudflare Workers Builds. Follow [Cloudflare delivery](cloudflare-delivery.md) when production acceptance gates pass. Do not connect the current local-only Worker for deployment.
