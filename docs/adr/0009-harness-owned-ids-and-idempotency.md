# 9. Harness-owned tool-call IDs and idempotency keys

- Status: Accepted
- Date: 2026-12-25

## Context

Approvals and side effects are bound to tool-call ids. Providers do not guarantee unique ids across turns; some return `call_0` on every turn. If ids are reused, a new `create_incident` call could match an old *approved* approval and execute without a fresh decision. Separately, a step can be re-executed after a crash or alarm retry, which could create the same incident twice.

## Decision

- When an LLM response arrives, **re-key every tool call** as `call_<step>_<index>_<random>` before persisting or emitting it. Provider ids are never used.
- Approvals have `UNIQUE(run_id, tool_call_id)`.
- `create_incident` uses `idempotency_key = runId:toolCallId` with `UNIQUE(idempotency_key)` and `INSERT … ON CONFLICT DO NOTHING`. A replay returns the existing incident with `deduplicated: true`.
- The executor processes tool calls in order and persists each result before the next call (TSD invariant I-2).

## Consequences

- Exactly one approval per call, and at most one incident per approved call, even across retries and crashes.
- Trace events, messages and approvals all refer to the same id, so correlation is easy.
- Read-only tools may run again after a crash between execution and persistence. This is harmless by design.

## Alternatives considered

- **Trust provider ids.** Unsafe, as shown above.
- **Make the whole step transactional.** Not possible: tools call external systems that are not part of the D1 transaction.
