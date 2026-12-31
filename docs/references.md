# References

Public documentation checked 2026-12-29. Pricing and current product behavior can change. URLs are for evidence, not a promise that a specific account supports a feature. All policy/limits/architecture decisions outside the linked product features are proposals of this project.

## Cloudflare
- CF1 [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) — free daily request allowance and CPU cap, paid billing.
- CF2 [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) — runtime constraints.
- CF3 [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) — rows, storage, databases, index overhead.
- CF4 [Remote MCP server](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/) — stateless handler, Streamable HTTP, OAuth separation.
- CF5 [MCP authorization](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/) — Authorization/Resource Worker roles.
- CF6 [Securing MCP servers](https://developers.cloudflare.com/agents/model-context-protocol/guides/securing-mcp-server/) — consent and checks.
- CF7 [Workers OAuth Provider v1 announcement](https://developers.cloudflare.com/changelog/post/2026-10-01-workers-oauth-provider-1x/) — split API, MCP 2026-07-28 support, legacy client compatibility.
- CF8 [Workers OAuth Provider repository](https://github.com/cloudflare/workers-oauth-provider) — implementation candidate; exact version and storage config to pin in PoC.

## Protocol
- P1 [MCP specification](https://modelcontextprotocol.io/) — tools, transport and authorization; pin applicable revision at implementation.
- P2 [A2A specification](https://a2a-protocol.org/latest/specification/) — Agent Card, tasks, messages, artifacts.
- L1 [ALP](https://agentliaisonprotocol.org/) — v0.1 draft and stated implementation maturity.
- L2 [ALP connection guide](https://agentliaisonprotocol.org/docs/guides/connect-an-agent/) — third-party reported client modes including Muse REST.
- L3 [ALP Claude guide](https://agentliaisonprotocol.org/docs/guides/connect-an-agent/claude/) — project-reported Claude Duet test (not vendor confirmation).
- L4 [ALP specification](https://agentliaisonprotocol.org/docs/spec/) — broker communications and bindings.

## Products
- O1 [Introducing dots](https://openai.com/index/introducing-dots/) — product capabilities and plugin ecosystem.
- O2 [Bringing dots to more people](https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/) — Plus and availability.
- M1 [How Muse works with Connectors](https://www.meta.com/en-gb/help/superintelligence/1687253048996149/) — custom connectors and secure storage.
- C1 [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) — Claude-family support, not sufficient evidence for Duet.
- X1 [Third-party connector claims](https://ashareapi.com/en/docs/guides/personal-agent/) — Grok Bot custom MCP and others; unverified by this project and not an official xAI specification.
