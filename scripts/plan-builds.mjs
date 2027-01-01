// Offline only. Never read API credentials or send the generated request.
const { WORKER_TAG, BUILD_TOKEN_UUID, GITHUB_OWNER_ID, GITHUB_REPO_ID } = process.env;
const { ORQ_D1_ID } = process.env;
const fields = {
  WORKER_TAG: [WORKER_TAG, /^[a-f0-9]{32}$/i],
  ORQ_D1_ID: [ORQ_D1_ID, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i],
  BUILD_TOKEN_UUID: [BUILD_TOKEN_UUID, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i],
  GITHUB_OWNER_ID: [GITHUB_OWNER_ID, /^[1-9]\d*$/],
  GITHUB_REPO_ID: [GITHUB_REPO_ID, /^[1-9]\d*$/],
};
for (const [name, [value, pattern]] of Object.entries(fields)) {
  if (!value || !pattern.test(value) || /^[0-]+$/.test(value)) {
    console.error(`Missing or invalid ${name}`);
    process.exit(1);
  }
}

console.log(JSON.stringify({
  script_tag: WORKER_TAG,
  git_repository: {
    provider_type: "github",
    provider_account_name: "TakiTake",
    provider_account_id: GITHUB_OWNER_ID,
    repo_name: "orqst8",
    repo_id: GITHUB_REPO_ID,
    branch: "main",
  },
  previews_enabled: false,
  production_settings: {
    root_directory: "/",
    build_token_uuid: BUILD_TOKEN_UUID,
    build_command: "npm ci --include=dev && npm run typecheck && npm run build:cloudflare",
    deploy_command: 'test "$WORKERS_CI_BRANCH" = main && test -f wrangler.production.jsonc && ./node_modules/.bin/wrangler versions upload --config wrangler.production.jsonc',
    environment_variables: {
      ORQ_D1_ID: { value: ORQ_D1_ID, is_secret: false },
      NODE_VERSION: { value: "24", is_secret: false },
      SKIP_DEPENDENCY_INSTALL: { value: "1", is_secret: false },
    },
  },
}, null, 2));
