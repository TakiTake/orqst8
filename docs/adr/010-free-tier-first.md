# ADR-010: Free-tier first

- Status: Proposed
- Date: 2026-12-29

## Context

固定費を最小化する。

## Decision

手動/Pull、静的UI、予算・停止制御。

## Alternatives

最初から全サービスとLLM APIを使うと学習・運用コストが増える。

## Consequences

バックグラウンド連携やリアルタイムUIは後段。

## Acceptance / review trigger

free capとCPUを測定し、制限時の挙動を確認。
