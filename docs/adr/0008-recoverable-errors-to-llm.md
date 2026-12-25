# 8. Return recoverable errors to the LLM, with budgets

- Status: Accepted
- Date: 2026-12-25

## Context

Errors come from different places and need different handling:

- **Infrastructure errors:** network failures, 5xx, timeouts.
- **Tool-domain errors:** unknown service, approval rejected.
- **Model mistakes:** invalid JSON, unknown tool, schema violations, empty replies.

Failing the run on every error is brittle. Retrying everything blindly wastes time and money, and can loop forever.

## Decision

Classify every error with a `code` and a `retryable` flag (`HarnessError` hierarchy), and handle it by class:

| Class | Handling |
| ----- | -------- |
| Transient (LLM 408/429/5xx/network/timeout/malformed body; tool `TOOL_TRANSIENT`/`TIMEOUT`) | Retry in place with exponential backoff, a bounded number of times, each attempt with its own timeout. |
| Non-retryable tool error, or retries exhausted | Return `{ok:false, error:{code, message}}` to the LLM as the tool result, and let it adapt. |
| Model mistake (bad JSON, unknown tool, invalid arguments, empty reply) | Do not execute. Return a structured error (or a nudge for empty replies) and increment `malformed_count`. Fail the run when the count exceeds `MAX_MALFORMED_RESPONSES`. |
| Repeated identical call (more than `maxIdenticalToolCalls`) | Do not execute; return `REPEATED_TOOL_CALL`. |
| Non-retryable LLM error (e.g. 401), or LLM retries exhausted | Fail the run with the error code. |

## Consequences

- The model can self-correct. In production, for example, the model asked for a non-existent `email-provider` service, received `SERVICE_NOT_FOUND` with the list of valid names, and continued correctly.
- Every failure mode is bounded by retry limits, the malformed budget, the loop guard, the step limit and the time budget.
- Error codes appear in trace events, results and run outcomes, which makes failures searchable.
- The model sees error text. Messages are written to be safe and actionable, with no secrets or stack traces.

## Alternatives considered

- **Fail fast on any error.** Simple but brittle; one typo by the model would kill the run.
- **Unlimited retries or reprompts.** Risks infinite loops and runaway cost.
