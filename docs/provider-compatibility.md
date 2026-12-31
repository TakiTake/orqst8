# Provider compatibility and evidence

Checked public sources 2026-12-29. No real account, subscription or live connector operation was tested for this design. General product support ≠ specific assistant access; availability can depend on account, region, plan and rollout.

Legend: **Official** = relevant feature documented by vendor; **Reported** = third party self-reported result, not independently verified; **Unknown** = no verified evidence gathered for this capability; **PoC** = to be tested. None of the four provider manifests is enabled.

| Product | Official evidence | Candidate connection | Push / autonomous polling / A2A |
|---|---|---|---|
| OpenAI Dot(s) | Official product and connected apps/plugins, proactive work, Plus rollout [O1/O2] | MCP/custom connector via supported plugin if Dot itself can invoke it; otherwise manual. Custom MCP availability to this Dot/account not confirmed | Unknown for arbitrary external wakeup, background polling interval, native A2A |
| Meta Muse | Official Custom Connector feature and secure credentials storage [M1] | REST custom connector, OAuth or token if supported/tested; ALP guide reports REST path [L2]. MCP specifics not confirmed | Unknown for external wakeup, sustained polling, A2A |
| xAI Grok Bot | No relevant official connector spec verified in this review | Candidate MCP/REST after checking official app settings/docs. Third-party claims [X1] are not verification | Unknown for external wakeup, unattended polling, native A2A |
| Claude Duet | Claude family remote MCP is officially documented [C1], but that page does not establish Duet-specific behavior | ALP project reports single Duet test with dev broker [L3]. Candidate MCP + OAuth, validate actual consent and tool permissions | Unknown for arbitrary wakeup, scheduled MCP invocation, native A2A |

ALP project says v0.1 draft and a reference implementation, with one multi-product test reported. Not a claim of vendor native ALP support. REST or MCP endpoints can be implemented without ALP. A2A native endpoint, model API and the consumer assistant are distinct products. Model APIs may be used in a separate future adapter with explicitly authorized costs; not a fallback automatically enabled.

## Test protocol per product

1. Record date, product and version, subscription, region, client OS, workspace settings, vendor official feature link. Do not use work accounts for personal test unless authorized.
2. Add custom connector only using official UI/feature; use HTTPS test endpoint and public toy project. Check OAuth discovery, redirect/PKCE, granted scopes, approval UX, token rotation/expiry and revoke. For REST, confirm secure credential store and supported auth; no browser cookies or internal endpoints.
3. Call whoami, list own inbox, confirm forbidden other project, attempt one harmless write (claim/result/message). Record whether human approval is required and actor/connection isolation.
4. Test closure of conversation and supported schedule/event mechanism only if documented and permitted. Measure whether a new task is discovered autonomously, delay, retry and stop. Do not send arbitrary webhook to vendor unless documented.
5. Test cancellation, duplicate submissions, credential disable and stop. Determine effective capabilities including pull/push/manual, artifacts, write.
6. Record test outcome in PR, independently review before setting enabled:true and integrationStatus:verified. Keep credentials and screenshots with tokens out of Git.

## Record template

| Field | Value |
|---|---|
| Product / plan / region / date | TBD |
| Official feature URL / protocol version | TBD |
| Auth / client registration / grant isolation | Not tested |
| Read / write / approval | Not tested |
| Background polling / external wakeup | Not tested |
| Revocation / cancellation | Not tested |
| Evidence (redacted log IDs, test commit) | TBD |
| Decision | disabled |

Manual fallback: owner reads/copies only approved project content to the AI, then registers output with attribution as a human-assisted result (not forged agent identity). Never treat pasted output as authenticated action.
