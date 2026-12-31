# ADR-004: GitOps reconciliation

- Status: Proposed
- Date: 2026-12-29

## Context

複数デプロイやイベント欠落で設定がドリフトする。

## Decision

完全snapshot、CAS、適用済みSHA、定期照合。失効はロールバック対象外。

## Alternatives

差分イベント適用は速いが欠落時に不整合。

## Consequences

適用トランザクションと復旧フローが必要。

## Acceptance / review trigger

重複・逆順・障害注入でも全体整合性を保つ。
