# 12. Graceful wrap-up when an execution limit is reached

- Status: Accepted
- Date: 2026-12-25
- Relates to: [ADR-0008](0008-recoverable-errors-to-llm.md) (error budgets)

## Context

Step and time limits are the guard against runaway loops (PRD: "prevent infinite loops"). In production testing, a run with `maxSteps = 1` stopped with `MAX_STEPS_EXCEEDED` immediately after the tools had returned useful data. The user saw only an error, even though the evidence needed for an answer was already in the conversation. A safety stop should not throw away work that has already been paid for.

## Decision

When `MAX_STEPS_EXCEEDED` or `MAX_DURATION_EXCEEDED` is hit, the harness makes **one extra, bounded wrap-up LLM call** before finishing.

- **No tools in the reply.** The call is sent with `tool_choice: "none"`. The tools stay declared so the conversation history remains valid.
- **Prompt.** An appended user message tells the model to answer from the information gathered so far and to state what could not be checked.
- **Unexecuted tool calls.** Any tool calls that were requested but never executed get a synthetic `{ok:false, error:{code:"NOT_EXECUTED"}}` result first, because the provider rejects tool calls that have no tool reply.
- **Timeout and failure.** The call has its own timeout (`wrapUpTimeoutMs`, default 30 s) and is **not** retried. If it fails, the run still finishes normally, and an `llm_error` event with `wrapUp: true` is recorded.
- **Outcome.** The run still ends as `limit_exceeded`, with the error code. If the model produced text, `final_answer` holds the partial answer. Token usage is counted.
- **Trace.** The `limit_exceeded` event is emitted at `warn` level, because a limit is an expected safety outcome, not a crash.
- **UI.** The UI shows an orange "Execution limit reached" alert and labels the answer "Partial answer".
- **Configuration.** Controlled by `wrapUpOnLimit` (default `true`).

## Consequences

- The user gets something useful from every limited run, and the limit is still enforced: the wrap-up call cannot request tools, cannot loop, and does not count as a step.
- At most one extra LLM call per run, bounded by its own timeout. This adds a little cost and latency to limited runs only.
- The run outcome makes clear that the answer is partial: the status is `limit_exceeded`, not `completed`.

## Alternatives considered

- **Hard stop with an error only** (previous behaviour). Simple, but wastes evidence already gathered and confuses users.
- **Reserve the last step for answering** (force `tool_choice: "none"` on step `maxSteps`). This hides the limit from the trace, and doesn't help when the *time* budget runs out mid-batch.
- **Summarise tool outputs without the LLM.** Deterministic, but produces raw data instead of an answer.
