# ADR-007: Secretless Git

- Status: Proposed
- Date: 2026-12-29

## Context

Gitの履歴に秘密が長期間残る。

## Decision

GitはcredentialRefのみ、Secretsとprovider storage。照合tokenはhash。

## Alternatives

暗号化した秘密をGitに置く方式もあるが個人開発で鍵管理が複雑。

## Consequences

秘密の復元やローテーションは運用手順で管理。

## Acceptance / review trigger

secret scan、ログ検査、失効・復旧演習。
