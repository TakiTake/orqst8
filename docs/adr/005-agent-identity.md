# ADR-005: Agent-level identity

- Status: Proposed
- Date: 2026-12-29

## Context

ベンダーが共通OAuthクライアントを使うことがある。

## Decision

owner承認でgrant→connection→Agentを1:1に束縛。

## Alternatives

共通APIキーや本文の名前はなりすましを防げない。

## Consequences

実際のAI個体の証明とは限らない。共有資格情報は制限または拒否。

## Acceptance / review trigger

異なるgrantの主体分離と共有クライアント試験。
