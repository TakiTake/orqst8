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

## Operator plan (blocked until release prerequisites and owner approval)

1. Check identity in a trusted, persistent CLI session with the locked Wrangler after `npm ci`. For identity only, run `npx wrangler login --scopes account:read user:read`, complete OAuth there and check `npx wrangler whoami`. This does not authorize Builds. Keep credentials out of chat, Git, shell history and CI.
2. Inventory the intended account first. For each approved environment (staging first, production separately), reuse verified resources or stop on collisions. Budget both against Free limits. With temporary account-scoped D1 Edit, run `npx wrangler d1 list` then only for a missing database set `cli="$PWD/node_modules/.bin/wrangler"` at repository root and run `"$cli" d1 create "orqst8-$stage"` from a clean directory outside the checkout using the locked binary by absolute path. Set `stage` explicitly to staging or production. Decline local config updates. Record the returned UUID with the account and environment.
3. Review a separate config per environment named `wrangler.$stage.jsonc`. Require Worker name and DB database_name `orqst8-$stage`, verified distinct UUIDs bound as DB, migrations_dir `infra/migrations`, matching ORQ_ENV, reviewed authenticated entry point and ASSETS, workers_dev and preview_urls false, no routes, domains or triggers. Reject any local fallback. Check `npm run build && npx wrangler deploy --dry-run --config "wrangler.$stage.jsonc"` offline. Only after independent bootstrap approval use temporary Workers Scripts Edit for the initial `npx wrangler deploy --config "wrangler.$stage.jsonc"`. This activates code. Check exposure and bindings before continuing. Keep staging manual and separate from production Builds. Never grant zone or migration privileges to Builds.
4. Authorize only the GitHub App installation as described below. Stop before saving dashboard defaults. Choose a dedicated build token for candidate uploads, verify effective permissions and account scope, and keep its UUID separate from its value. Workers Scripts Edit can also activate code. Enforce review on main, dependency scripts, build settings and operator access. Do not assume an upload-only credential or Worker-level isolation. Stop if the available scope is unacceptable.
5. Use the [Builds REST API](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/) for initial configuration. Wrangler runtime config cannot connect GitHub. Use a temporary **user-owned** token restricted to the target account with Workers Scripts Read and Workers Builds Configuration Edit for setup only. Under `/client/v4/accounts/{account_id}`, match GET `/workers/scripts` by exact production name and export its tag as WORKER_TAG. Export only the dedicated build token identifier as BUILD_TOKEN_UUID. Verify IDs independently. Generate the body offline in Bash.

```bash
set -eu
GITHUB_OWNER_ID=$(gh api repos/TakiTake/orqst8 --jq '.owner.id')
GITHUB_REPO_ID=$(gh api repos/TakiTake/orqst8 --jq '.id')
export GITHUB_OWNER_ID GITHUB_REPO_ID
node scripts/plan-builds.mjs
```

Review stdout privately. The generator checks syntax only. GET `/builds/workers/{worker_tag}` first. If already connected, compare settings and review changes via `cf builds workers edit`. Stop on ambiguous errors. Only on confirmed absence and explicit connection approval POST the reviewed JSON to `/builds/workers` using an authenticated API client. Treat connection as potentially starting a build. Read back branch, repository, token UUID, commands and disabled Previews, then revoke setup access. Verify no PR builds and unchanged active version after the first candidate. Disconnect on drift. No API call is made by this script.

## Cloudflare dashboard reference (after production gates pass)

In [Cloudflare dashboard](https://dash.cloudflare.com/) select Workers & Pages → intended Worker → Settings → Builds → Connect. Authorize the Cloudflare GitHub App for **TakiTake/orqst8 only**. Use the following settings; verify the Worker name matches the reviewed production Wrangler config before saving.

| Field | Value |
|---|---|
| Repository | TakiTake/orqst8 |
| Production branch | main |
| Root directory | / |
| Build command | `npm ci && npm run typecheck && npm run build` |
| Deploy command | `test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && ./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc` |
| Preview builds | Off initially |
| Node runtime | NODE_VERSION=24, SKIP_DEPENDENCY_INSTALL=1 |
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
