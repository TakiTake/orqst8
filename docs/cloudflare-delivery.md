# Cloudflare Workers Builds — continuous delivery

Status: **design / not connected**. The current `wrangler.jsonc` and local authentication are development-only; do not use them for a Cloudflare deployment. No remote Worker, D1 or paid plan is assumed provisioned.

## Responsibility

```mermaid
flowchart LR
  PR[GitHub PR] --> CI[GitHub Actions: validate/test]
  CI --> M[Owner-approved merge to main]
  M --> CF[Cloudflare Workers Builds: build]
  CF --> U[Upload candidate Worker Version]
  U --> A[Owner approval in Cloudflare]
  A --> V[Promote reviewed version]
  V --> G[Cloudflare-side GitOps apply]
```

GitHub holds source, PR review and CI checks. Cloudflare owns the delivery credential, build log, version upload and traffic promotion. A GitHub PR or successful build is not proof that a version has been activated. The applied manifest revision remains separately observable in D1.

## Cloudflare dashboard configuration (after production gates pass)

In [Cloudflare dashboard](https://dash.cloudflare.com/) select Workers & Pages → intended Worker → Settings → Builds → Connect. Authorize the Cloudflare GitHub App for **TakiTake/orqst8 only**. Use the following settings; verify the Worker name matches the reviewed production Wrangler config before saving.

| Field | Value |
|---|---|
| Repository | TakiTake/orqst8 |
| Production branch | main |
| Root directory | / |
| Build command | `npm run typecheck && npm run build` |
| Deploy command | `test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && npx wrangler versions upload --config wrangler.production.jsonc` |
| Preview builds | Off initially |
| Node runtime | 24 (set NODE_VERSION to 24 if needed) |
| Build credentials | Cloudflare-managed, least privilege, dedicated to this Worker |

The deploy command intentionally fails when the reviewed production config is missing. Once available it uploads a version without automatically promoting traffic. Use the locked dependency install and enforce all required GitHub CI checks before main changes; do not replace CI with a deploy action. Confirm the build image and lockfile compatibility during the first real build. Record `WORKERS_CI_COMMIT_SHA`, build ID, Worker Version ID, approval, and active version. Do not rely on build queue arrival order.

Cloudflare Workers Builds is configured in the dashboard or [Builds API](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/), not inside Wrangler's configuration file. Keep the account identifiers, build token, OAuth/IdP credentials, and reconciler credentials out of Git. Production runtime secrets stay in Workers Secrets. The example values are not live settings.

## Release prerequisites

- Implement and test owner authentication, per-agent verified identity, deny-by-default policy, revocation, production config and actual remote D1 bindings. No local mock credentials or fixture data.
- Protect main (required CI, reviewed PRs; no unreviewed direct pushes). Confirm protection settings with the repository owner.
- Create a separate reviewed `wrangler.production.jsonc`, ensure no placeholder D1 IDs or local mode, and explicitly disable Version URLs unless they are securely protected. Never use production resources for PR tests.
- Configure separate staging/production data and credentials; enable isolated branch Previews only after verifying isolation of every resource.
- Confirm free-tier build and runtime budget. No paid upgrade or production deployment without owner approval.

## Promotion and GitOps

1. Check candidate build/test status, commit SHA and Worker identity. Apply only additive/backward-compatible D1 migrations against explicitly selected production D1 after review and backup; candidate upload is not a schema migration. Do not run the local fixture remotely.
2. Promote the exact approved Worker Version in Cloudflare Deployments. The first Worker bootstrap requires a separately approved initial deployment.
3. Verify health/authentication against intended environment and the active version. Version URLs, if enabled, may reach production resources; use dedicated staging for integration tests.
4. The Cloudflare-side publisher performs authenticated manifest reconciliation for the approved SHA, verifies current trusted main and active version, and uses CAS to activate the snapshot. Record version and applied config separately. Reject stale snapshots and preserve last good state on invalid/failing publish. Do not introduce GitHub-side publish credentials.
5. Roll back code via Cloudflare version history if needed; storage changes and revoked identities are not reverted by a code rollback. Use forward-compatible recovery/migration and reviewed Git revert for configuration changes.

If the owner later wants continuous **deployment**, the approved Cloudflare deploy command can switch to `npx wrangler deploy --config wrangler.production.jsonc` after the gates and release policy are updated. Do not silently change to auto-activation.

## Sources

- [Workers Builds GitHub integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/)
- [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
- [Build image / version pinning](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)
- [Versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/)
- [Version URLs and resource boundaries](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)
