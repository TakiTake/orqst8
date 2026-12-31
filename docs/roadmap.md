# Free-tier-first MVP roadmap

## Cost target (USD, 2026-12-29 source check)

| Service | MVP | Reference free allowance / constraint |
|---|---|---|
| Workers | Dashboard/API/AS/RS | 100,000 requests/day; 10 ms CPU/invocation |
| Static Assets | React SPA | static-only requests free; Worker invocation counts separately |
| D1 | canonical state | 5M rows read/day, 100k rows written/day incl indexes, 5 GB total, 10 DBs |
| KV | OAuth provider store if required | separate allowance; confirm actual reads/writes and provider storage requirements |
| Workers Secrets | key storage | platform limits apply |
| Access | human login candidate | verify Access plan/host eligibility; fallback OIDC |
| DO / Workflows / Queues / R2 | not required | validate current terms if enabling |
| LLM API / domain | not required | external subscriptions, API billing, domain, GitHub usage/IdP separate |

Sources: [references](references.md). Quotas are per-account where documented; other projects share budget. Free caps can reject requests. No guarantee of zero spend for external services. Workers Paid starts at $5/month per account per official pricing; additional metered costs possible. Require explicit owner decision before paid upgrade or external APIs.

## Example load (conservative planning)

4 agents, each polls once per 120 seconds *if supported*; 2 active dashboard hours per day at 30 seconds; 30 tasks/day at 20 logical calls/task. Estimate 2 Worker invocations/call (auth or internal calls) and 100 management/other invocations:
(4 × 720 + 240 + 600) × 2 + 100 = 7,540 Worker invocations/day, about 7.5% of free quota. Actual MCP exchanges, AS checks, internal bindings, retries, cron and logs must be measured. Assume 25 rows read per logical call and 10 rows written per mutating task call: ~93,000 reads, ~6,000 writes/day, before OAuth, index amplification, and background work. Idle polling not logged as audit write per poll; sample health and update lastSeen no more than once per 5 minutes. No guarantee of these figures.

CPU 10 ms/request is the key constraint: auth, parsing, validation/cryptography may exceed it. Measure actual deployed requests incl cold starts/large valid inputs; CI validates YAML/schema without deployment credentials; Cloudflare-side trusted publisher sends the bounded snapshot after approved promotion, and the server still validates strict canonical JSON. Break work into bounded transactions, do not weaken authentication. If workload cannot fit, stop/limit features or ask owner to approve paid plan; don't use retries to bypass quotas.

Budget: dashboard shows observed usage, warn at 60% and 80% of accounting budget; at 80% reject new nonessential tasks/dispatches, maintain owner stop/revocation while quota allows; if provider cap reached fail closed. Use exponential backoff+jitter, pull only when needed, ETag/cursors for UI, index project/status/assignee, no frequent full table scans. Rate limit before application where available. Provider spending caps may only cover certain products; separate limits for external APIs.

## Phase plan

| Phase | Scope | Acceptance / gate |
|---|---|---|
| 0 Compatibility spike | Local mock + MCP Inspector, one real connector if available; official docs/plan check; AS/RS and owner consent; measure Worker CPU/D1/KV | Connect via documented path, whoami, read-only task list, revoke and reject; no secrets/log leaks; record product/plan/region/version. If blocked, remain manual |
| 1 Core + GitOps MVP | React dashboard, Hono Workers, D1, manifests, validation/reconcile, owner login, manual tasks/messages/review + mock | two projects; claim collision/idempotency/lease; PR→applied SHA; invalid/stale snapshot and removal deny; infra free-plan tests |
| 2 Real Agents | MCP stateless server; REST fallback if documented; per-agent invitations, grants, permissions, connector test matrix | at least two distinct independently authenticated local agent principals can exchange tasks and result; verify each actual target provider separately; no unsupported claims |
| 3 Orchestration | task delegation, approval, retry, cost & kill switch; optional DO/WebSocket, Workflows/Queues when necessary | no infinite loops, cancel/timeout, clear human approval, bounded cost, recovery drill |
| 4 SDLC | scoped GitHub App, PR artifact links, CI callbacks; optional A2A/ALP Adapter | human-reviewed merge/deploy, stable core under adapter swap, external task mapping and conformance tests |

Phase 1 can proceed without vendor connection. If only one real client works, document actual result; do not label phase 2 complete. A2A is not a prerequisite for MCP and ALP is not required for single-owner MVP.

## Proposed repository layout on implementation

```
apps/dashboard/
apps/api-worker/
apps/auth-worker/
apps/mcp-worker/
packages/core/
packages/protocols/{mcp,rest,a2a,alp,mock}/
packages/identity/
packages/storage/
docs/
schemas/
manifests/
contracts/
tests/
infra/
.github/workflows/
wrangler.jsonc (per Worker)
```

## Definition of done (MVP)

- Owner authenticates, reviews desired vs actual configuration, revokes connection, pauses work.
- Per-agent and per-project controls work on all operations; no provider-specific object in Core.
- Each task has lease/version/idempotency, audit, durable state and manual fallback. Verified real connectors have evidence record. Unverified candidates remain disabled.
- GitHub CI validates manifests and tests; Cloudflare Workers Builds owns delivery of reviewed main. Owner-approved promotion precedes atomic desired-state apply; stale changes rejected. Documentation explains local/dev/prod separation.
- Free plan monitored with real measurements; 30-day retention/90-day audit policy implemented or explicitly reviewed. No automatic paid provisioning.
