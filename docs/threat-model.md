# Threat model

This model includes planned mitigations. See [current boundaries](identity.md) and the [Sandbox](sandbox.md) for deployed profiles.

## Scope

Internet-facing control plane; single authorized owner; third-party AI services and their connectors are untrusted with respect to instructions, model outputs, and supplied IDs. Git repository is a trusted desired-state source only after branch/review verification. Cloudflare, GitHub and IdP are trusted infrastructure with provider residual risks. Data sent to a vendor may be retained under its own terms. No production company secrets or regulated data in personal environment.

Assets: identity grants, owner session, project content, Git code and artifacts, authorization policy, audit history, cost budget, service availability. Boundary transitions: browser→dashboard, connector→MCP/REST, AS→RS, adapter→Core, Cloudflare publisher→reconciler, Core→external destinations. Use TLS, authenticated connections, server-side checks, audit, input limits.

| Threat | Priority | Control | Residual / test |
|---|---|---|---|
| Spoofed Agent ID / shared connector | High | grant-to-connection binding; ignore body actor; isolate or reject shared credentials | provider instance may not be attested; cross-agent test |
| OAuth CSRF/code interception/mix-up | High | PKCE S256, state, issuer/audience/resource, strict redirects, validated consent | SDK/client compatibility test |
| Malicious dynamic client registration | High | registration != authorization, explicit owner invitation, rate limits | unknown client unable to read data |
| Stolen access/refresh/API token | High | short TTL, rotate/revoke, hash random REST tokens, redact, live registry check | until detection token usable; revocation test |
| Horizontal access / confused deputy | High | project membership, scope-role intersection, object-level checks, no token forwarding | negative test each route/tool |
| Prompt injection / indirect instructions | High | treat message/artifact contents as data, restrict tools, human approval, no privilege expansion | AI may still disclose already-readable info |
| Cross-vendor leakage | High | classification + destination allowlist, no internal/restricted data transfer in MVP | vendor retention, owner misclassification |
| Malicious task delegation / infinite loop | High | depth/counter/global budget, least privilege, no self-approval, pause | count retries and subtasks; bounded test |
| SSRF / hostile discovery documents | High | endpointRef resolver, HTTPS and approved hosts, block private/link-local/metadata, validate redirects and DNS/proxy behavior, bounded fetch | DNS rebinding and metadata parsing test |
| Git supply chain / stolen build credential | High | protected main, Cloudflare-scoped build credentials, no GitHub production secrets, pinned CI actions, review policy changes, disable non-production builds until isolated | compromised owner remains root risk |
| Manifest tampering / stale sync | High | complete snapshot/hash, apply auth, CAS generation, tombstones | concurrency/failure tests |
| Race / duplicate external action | High | lease/fencing, idempotency, outbox, uncertain delivery quarantine | cannot guarantee remote exactly-once |
| XSS / UI CSRF / session theft | High | escape rendered content, sanitize Markdown, CSP, secure HttpOnly same-site cookies, CSRF checks and origin | security tests with hostile content |
| Artifact malware / arbitrary URL | Medium | store links/digests, never execute/fetch arbitrary content, owner review, future sandbox scanning | human may open malicious file |
| DoS / cost exhaustion | High | Free plan, request size/page/rate restriction, bounded retries, daily budget, kill switch | public request quota exhaustion before app can reject |
| Repudiation / log tampering | Medium | audit events, correlation, append-only app API, restricted operator access, periodic export | D1 admin can alter; no tamper-proof guarantee |
| Backup leak / grant resurrection | High | encrypted restricted exports, exclude plaintext secret, restore with revalidation/revocation | recovery drill |
| Dependency compromise | High | lockfiles, review dependency updates, automated vulnerability scanning, least privilege | unknown vulnerabilities |
| Cloud/IdP outage | Medium | fail closed for auth, durable task state, backoff, owner resume | no high-availability SLA |

## Incident procedure

1. Owner sets global stop and disables affected connections; reject new task claims and dispatches.
2. Revoke grants/refresh tokens/API tokens; rotate deployment/KEK/IdP credentials as applicable.
3. Preserve sanitized audit and applied SHA; identify affected projects/artifacts/vendors, check outbound side effects independently.
4. Remove leaked data from repository/history according to incident scope; rotate any exposed secret even if Git history cleaned.
5. Restore last good configuration without resurrecting old grants, re-enroll agents, enable after owner review.

## Security release gates

No unauth MCP deployment with project data. No secrets in repo or trace; no agent deploy/merge privileges. All routes enforce authorization in Core; no public Core bypass. Test SSRF and injection before enabling push. Restore/kill-switch/least-privilege tests passed. Review actual provider data processing and plan restrictions before enabling any integration.
