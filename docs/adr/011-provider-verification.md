# ADR-011: Provider verification

- Status: Proposed
- Date: 2026-12-29

## Context

製品全体の公式資料は各Agentの機能を保証しない。

## Decision

未検証はdisabled、接続証跡と運用能力テストで有効化。

## Alternatives

非公式の内部API/ブラウザセッション依存は採用しない。

## Consequences

すべての製品が参加できる保証はない。

## Acceptance / review trigger

各製品で認証・権限・停止・承認を実機検証。
