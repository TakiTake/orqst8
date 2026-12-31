# Identity, authentication and authorization

## Trust and roles

OAuth is delegated authorization, not proof that a named AI product executed an operation. The owner authenticates and binds an OAuth grant to a particular local Agent identity. Client ID identifies an OAuth client registration, not necessarily an isolated bot instance. Do not trust a name, URL, user agent string, or an actor field supplied by an LLM. If the provider shares credentials across agents, classify the connection as shared and do not claim independent vendor-level identity; restrict it to a single local principal or reject it.

| Principal | Authentication | Authorization |
|---|---|---|
| Human owner | Cloudflare Access JWT verified by Worker or OIDC session | owner-only invite/revoke/approval |
| MCP client acting for owner | OAuth authorization code + PKCE S256 | local Agent identity, delegated scope, current policy |
| REST connector | OAuth if supported, else random per-connection bearer token | same local scope and project policy |
| Self-hosted agent | separate confidential OAuth client credentials only after implementation and testing | machine identity, least privilege |
| GitOps publisher | Cloudflare-side scoped publish credential / verified active version and apply request | configuration only, no agent actions |
| Internal Workers | Service Bindings (no public alternative) | explicit operation and trusted identity context |

## Components and boundaries

- Authorization Server: Cloudflare Workers OAuth Provider v1 API, owner's authentication via approved IdP, explicit consent, OAuth metadata, authorization/token/revocation facilities. Use library-specified KV/storage bindings, confirm revocation behavior. No homemade OAuth protocol.
- Resource Server: OAuthResourceServer validates bearer via Service Binding, then resolves local connection record from trusted grant context. Use SDK's version-specific interfaces; AS/RS routes are not hidden behind a separate login prompt.
- Identity Registry (D1): owner_id, agent_id, connection_id, client_id, grant reference, credential type, granted scopes, state, verified capabilities, policy revision, revoked_at, expires_at. No plaintext bearer.
- Authorizer (Core): deny by default, dynamic policy check on each tool call and dispatch.

## Invitation and OAuth

```mermaid
sequenceDiagram
  actor O as Owner
  participant UI as Dashboard
  participant AS as Authorization Worker
  participant C as AI Connector
  participant R as Resource Worker
  participant D as D1 Identity / Policy
  O->>UI: Select Git-defined agent and create invitation
  UI->>D: Store one-time expiring hashed invitation
  O->>C: Configure MCP URL
  C->>R: Unauthenticated request
  R-->>C: 401 + protected resource metadata reference
  C->>AS: Discover AS, register/identify client
  C->>AS: Authorize (state, redirect URI, PKCE challenge)
  AS->>O: Login + consent + bind invitation
  O->>AS: Approve exact agent, client, scope, project
  AS->>D: Atomically consume invitation, bind grant
  AS-->>C: Authorization code via registered redirect
  C->>AS: Exchange code + verifier
  AS-->>C: Access / refresh token if supported
  C->>R: Bearer token + tool call
  R->>AS: Validate token over Service Binding
  R->>D: Verify active grant and current permissions
  R-->>C: Authorized result or denial
```

Invitation: 256-bit random token, single use, 10-minute TTL, stored only as hash. Owner's dashboard creates it for an enabled Git identity; disabled candidates can be enrolled only in a distinct test environment with isolated public sample data. Do not ask the AI to paste human SSO credentials or invitation secret into prompts. At browser consent, owner selects intended invitation and confirms client identity/redirect destination from a trusted session. Bind only on successful authorization; consume atomically; if token issuance fails require a new invite. One grant maps to exactly one connection and Agent. Reusing an OAuth client registration for a second Agent requires a new grant and disambiguation; if provider cannot keep them isolated, fail closed.

Follow supported MCP auth version: HTTPS, PKCE S256, exact redirect matching (spec-defined loopback exception if supported), state/CSRF validation, protected-resource and AS metadata, resource binding/audience, issuer checks, no implicit/password grants, token passthrough prohibited. OIDC login additionally validates nonce/issuer/audience. Consent must display actual client, redirect host, project, scopes and local identity; protect against clickjacking, CSRF and open redirect. Client registration is not enrollment. Restrict registration/callback rate and review client metadata fetches (SSRF).

Initial target access token TTL 15 min, refresh grant max 30 days, rotate refresh tokens and detect reuse where provider supports it. Verify actual SDK and client behavior before production; if unavailable, shorter grant/reconsent or reject. Do not silently weaken revocation. On every request look up connection and current policy in consistent D1 read path (no stale replica for security checks). Revoke by first disabling connection in D1, then revoking provider grant and refresh tokens, cancel/hold tasks, deny all new accesses. D1 guard protects against provider token revocation propagation delay. Already received data cannot be recalled.

## REST fallback

Only if the connector officially supports custom API requests and secure credential storage. Generate 32 random bytes via cryptographic RNG, base64url, use prefix + random secret, display once to owner in secure UI, provision to connector secret store, never ordinary chat. Store indexed token ID and SHA-256 digest of high-entropy secret; constant-time compare, expiry (initial 30 days), rotation/revocation, no query-string tokens. No shared tokens, no dashboard admin token. Existing OAuth unsupported clients can remain manual. client_credentials is a future machine-client path, not an assumed feature of Workers OAuth Provider.

## Effective permissions

Allow iff:
1. identity and grant valid, correct resource and client binding;
2. manifest enabled, operational kill switch off, security revision current;
3. membership in target project, scope grants action, role permits action;
4. object-level checks: assignee for claim/start/submit, lease + expectedVersion, sender inferred from auth, recipient same approved membership;
5. current project classification and disclosure rules allow destination;
6. per-agent/task/project budget and state allow action;
7. required owner approval exists for exact immutable operation and has not been consumed.

Effective scope = token scope ∩ current project role ∩ owner grant ∩ operation policy. Permissions are never taken from Agent capability text. task.assign and delegation require same-project target and assign permission; child task permissions/authority and data visibility cannot exceed parent's approved delegation boundary. Reviewer cannot approve their own output. MCP tool visibility is UX only; enforce authorization on invocation.

Human approves PR merge, deploy, destructive operation, external sharing, secret/policy changes. MVP does not expose those agent operations. If future approval is supported, bind project, actor, target, action, digest, expiry, single-use nonce; recheck before execution; stale approval is invalid. No implicit approval from chat text.

## Secrets

- Workers Secrets: IdP secret, deploy/app master keys; distinct per environment. Do not expose to Agents.
- OAuth library: its own token/grant persistence; verify actual encryption, hashing, rotation and backup properties.
- D1: hashed invitations and REST tokens; if outbound credentials must be recovered, AES-GCM using per-record DEK, random unique IV, contextual AAD (environment/connection/version), wrapped DEK via KEK in Workers Secrets. Store ciphertext, IV, wrapped key, key version; rotate KEK by rewrap and revoke old credentials if compromise suspected. No need for an outbound secret vault in MVP.
- Cloudflare Workers Builds: use a per-project least-privilege build/deploy credential and keep operational publish secrets separate from build variables. GitHub Actions is CI-only and receives no production secrets. Preview builds must not read production secrets or D1; initially disabled. GitHub runtime integration later uses a scoped GitHub App, not owner PAT.
- Never log Authorization, token, code, raw invitation, OAuth callback query, or decoded secret. Rotate on leak, audit and invalidate related sessions.

## Acceptance tests

Different agent grants have distinct local IDs; same named agent cannot impersonate another; invalid issuer/resource/redirect/state/verifier denied; invite replay denied; dynamic registration alone cannot access tools; refreshed revoked grant denied; disabled manifest overrides still-valid token; API token cannot call admin; project crossing, privilege increase, self-review, duplicate approval blocked. Test access tokens obtained by two different connectors and one shared vendor OAuth client. Record client version and result without secrets.
