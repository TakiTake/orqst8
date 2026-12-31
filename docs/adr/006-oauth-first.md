# ADR-006: OAuth first

- Status: Proposed
- Date: 2026-12-29

## Context

外部AIがユーザー承認と限定権限で接続できる必要。

## Decision

認可コード＋PKCE、AS/RS分離。OAuth不可RESTのみ個別期限付きtoken。

## Alternatives

自作プロトコル／永続共通APIキーはリスクが大きい。

## Consequences

互換性を確認し、未対応はmanual。

## Acceptance / review trigger

OAuth discovery, consent, revoke, mix-up/CSRF負試験。
