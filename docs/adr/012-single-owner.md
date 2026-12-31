# ADR-012: Single owner

- Status: Proposed
- Date: 2026-12-29

## Context

個人開発に組織間のFederationを導入すると過剰。

## Decision

単一owner、project単位認可。ALPは将来オプション。

## Alternatives

初期からmulti-tenant/Federationは機能豊富だが複雑。

## Consequences

複数owner・組織間通信は別ADRと脅威モデルが必要。

## Acceptance / review trigger

project横断拒否、ownerの停止操作。
