# ADR-001: Cloudflare Native

- Status: Proposed
- Date: 2026-12-29

## Context

個人開発の運用負担と固定費を削減したい。

## Decision

Workers + Static Assets + D1。OAuth storageのみ追加。DO・Workflows・Queuesは後段。

## Alternatives

VM＋PostgreSQL＋Temporalは柔軟だが常時運用と費用が増える。

## Consequences

CPU・DB上限がボトルネック。無料で成立しない場合は機能制限か明示的有料承認。

## Acceptance / review trigger

実環境で認証込みのCPU・D1/KV消費を測定。
