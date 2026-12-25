# Architecture Decision Records

The format follows [Michael Nygard's template](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions): context → decision → consequences, plus the alternatives that were considered. To change a decision, add a new ADR that supersedes the old one; don't edit accepted ADRs.

| #    | Title                                                                                          | Status   |
| ---- | ---------------------------------------------------------------------------------------------- | -------- |
| 0001 | [Record architecture decisions](0001-record-architecture-decisions.md)                          | Accepted |
| 0002 | [Cloudflare Workers + D1 as the platform](0002-cloudflare-workers-and-d1.md)                    | Accepted |
| 0003 | [One Durable Object per run, driven by alarms](0003-durable-object-per-run.md)                  | Accepted |
| 0004 | [Agent loop as a persisted, step-wise state machine](0004-persisted-step-state-machine.md)      | Accepted |
| 0005 | [Human approval as a paused run state](0005-approval-as-paused-state.md)                        | Accepted |
| 0006 | [Provider-agnostic OpenAI-compatible LLM adapter](0006-openai-compatible-llm-adapter.md)        | Accepted |
| 0007 | [Zod schemas as the single source of truth for tool contracts](0007-zod-tool-contracts.md)      | Accepted |
| 0008 | [Return recoverable errors to the LLM, with budgets](0008-recoverable-errors-to-llm.md)         | Accepted |
| 0009 | [Harness-owned tool-call IDs and idempotency keys](0009-harness-owned-ids-and-idempotency.md)   | Accepted |
| 0010 | [Polling instead of streaming for run progress](0010-polling-over-streaming.md)                 | Accepted |
| 0011 | [Deterministic testing with a scripted LLM and real D1](0011-testing-strategy.md)               | Accepted |
