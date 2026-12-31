# ADR-003: Declarative configuration

- Status: Proposed
- Date: 2026-12-29

## Context

手作業の設定が増えると再現性を失う。

## Decision

Agent/Project/Policy YAMLをGit管理、Schemaと参照検証。

## Alternatives

DB/UI直接編集は簡単だが履歴とレビューが不十分。

## Consequences

UIは状態表示のみ、設定変更はPRへ誘導。

## Acceptance / review trigger

全サンプル検証と不正参照拒否。
