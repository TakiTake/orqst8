# ADR-013: Cloudflare-side continuous delivery

- Status: Accepted for delivery ownership; staged promotion is proposed, implementation pending
- Date: 2026-12-31
- Extends ADR-001, ADR-004, ADR-007 and ADR-009.

## Decision

GitHub Actions runs secretless CI. Cloudflare Workers Builds is the sole automated delivery path for Worker code. Connect the repository to the intended Worker and use protected `main` as the production branch. Start with candidate version upload and owner-controlled traffic promotion instead of automatic production activation. Apply validated desired state only after the corresponding version is promoted and verified; the reconciler maintains its separate SHA/hash/CAS state.

## Alternatives

- GitHub Actions + Wrangler deploy: rejected, would put Cloudflare delivery credentials and orchestration on GitHub.
- Auto-deploy on merge: possible when the owner explicitly changes the release policy and production acceptance gates have passed.
- Cloudflare Pages: not chosen for the API/Worker+D1 full-stack application.

## Consequences

Build and release settings are configured in Cloudflare, independent of Git-managed Wrangler runtime settings. No credentials in GitHub CI. Branch previews stay off until secret/data isolation is proven. D1 changes require backward-compatible, reviewed migrations before promotion; version rollback is not database rollback. Cloudflare build quota and environment are measured before enabling additional Workers.

See [Cloudflare delivery](../cloudflare-delivery.md) for connection settings, acceptance gates and operations.
