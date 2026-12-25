# 4. Agent loop as a persisted, step-wise state machine

- Status: Accepted
- Date: 2026-12-25

## Context

A naive agent loop is a `while` loop over in-memory messages. It cannot pause for approval, cannot survive a restart, and cannot be inspected while running. The loop must also be testable without Cloudflare or a real LLM.

## Decision

Implement the loop as `AgentHarness.step(runId)`. Each call does **one unit of work**, then persists the result:

1. If the last assistant message has unanswered tool calls, execute them in order. Persist each `tool` message as soon as it is produced.
2. Otherwise, after checking the limits, call the LLM once and persist the assistant message.

`step()` returns `continue`, `paused`, or `finished`. The conversation (`messages`), trace (`events`), approvals, and counters live in a `RunStore`.

The harness depends only on interfaces:

- `RunStore`
- `LLMProvider`
- `ToolRegistry` / `OpsData`
- `Logger`
- injected `sleep` and `now`

Production wires in D1 and DeepSeek; tests wire in in-memory stores and a scripted LLM.

## Consequences

- Pausing is free: return `paused` and do nothing until an external event re-schedules the run.
- Progress is crash-safe at tool-call granularity: a re-executed step resumes from the first unanswered call.
- Status transitions are conditional updates, so a concurrent cancel always wins. Counters are written in the same update as every status transition (TSD invariants I-3 and I-4).
- The run's state is fully inspectable at any time through the API.
- Each step reloads all messages from the store, so cost grows with conversation length. This is fine for bounded runs (at most 20 steps).
- Splitting LLM calls and tool execution into separate steps adds one scheduling hop per iteration.

## Alternatives considered

- **An in-memory `while` loop with periodic snapshots.** Snapshots get out of sync, and approval needs ad-hoc suspension.
- **An agent framework (for example LangGraph or the Cloudflare Agents SDK).** Faster to start, but it hides the very state and loop design under evaluation, and adds a dependency surface.
