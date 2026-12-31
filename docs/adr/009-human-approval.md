# ADR-009: Human approval

- Status: Proposed
- Date: 2026-12-29

## Context

AIの誤判断や注入が外部副作用を生む。

## Decision

重要操作は人間がdigest・対象・期限を明示承認。MVPでは実行機能を露出しない。

## Alternatives

完全自動には速度の利点があるが不可逆操作へのリスク。

## Consequences

自動化の範囲が狭まる。

## Acceptance / review trigger

自己承認、承認再利用、対象変更を拒否。
