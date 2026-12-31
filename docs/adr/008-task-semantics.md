# ADR-008: Durable task semantics

- Status: Proposed
- Date: 2026-12-29

## Context

AI処理は非同期でエラー・重複・期限切れが起きる。

## Decision

D1 transaction、lease fencing、idempotency、outbox。

## Alternatives

単純なstatus上書きは競合・重複処理の危険。

## Consequences

外部exactly-once不可。結果不明時に自動再送しない。

## Acceptance / review trigger

同時claim、古いlease、同一key異payload、送信timeout。
