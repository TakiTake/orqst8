# ADR-002: Protocol isolation

- Status: Proposed
- Date: 2026-12-29

## Context

MCP、A2A、ALPの能力とデータ表現が異なる。

## Decision

Inbound/Outbound PortとCanonical Commandを分離し、push能力は交渉。

## Alternatives

A2AにCoreを直接依存させると既存MCPクライアントとの互換性や移行が複雑。

## Consequences

翻訳と契約テストが必要。未対応は明示的に拒否。

## Acceptance / review trigger

同一タスクの履歴を維持しつつMCP→RESTを切替、二重送信なし。
