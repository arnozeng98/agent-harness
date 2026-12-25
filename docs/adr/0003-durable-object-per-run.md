# 3. One Durable Object per run, driven by alarms

- Status: Accepted
- Date: 2026-12-25

## Context

A run can take tens of seconds to minutes: several LLM calls, tool retries and timeouts. It can also wait indefinitely for a human. Running the loop inside the HTTP request ties it to the client connection. `ctx.waitUntil` is capped at about 30 s after the response. Two concurrent executions of the same run (for example, a double click on "approve") must not interleave.

## Decision

Create one `RunExecutor` Durable Object per run, addressed by `idFromName(runId)`.

- `schedule(runId)` (RPC) stores the run id and calls `setAlarm(now)`.
- `alarm()` executes exactly one `harness.step(runId)`. If the outcome is `continue`, it sets the next alarm immediately. If the outcome is `paused` or `finished`, it stops.
- If a step throws, the alarm handler rethrows, and the platform retries the alarm with backoff. After 3 retries, the run is marked `failed` with `EXECUTOR_ERROR`.
- The object stores only the run id. All agent state stays in D1 ([ADR-0004](0004-persisted-step-state-machine.md)).

## Consequences

- Execution is decoupled from clients: the browser can close, and the CLI can attach later (`--run-id`).
- Durable Objects run single-threaded per id, so steps of the same run never run concurrently.
- Alarm retries give free crash recovery. If an alarm is lost, `POST /runs/:id/resume` re-schedules the run.
- There is a small scheduling latency between steps, and each step reloads state from D1. This is acceptable at the current scale.

## Alternatives considered

- **Run inside the request with SSE streaming.** Simple, but the run dies when the client disconnects, and long runs are fragile.
- **Cloudflare Workflows (`step.do`, `waitForEvent`).** A natural fit for durable steps and approvals. But it hides the loop and state machine inside the platform, which is the very thing being evaluated, and makes custom limits and tracing harder to show.
- **Cloudflare Queues.** Durable, but it requires the paid plan, and it doesn't serialize the steps of a run without extra locking.
- **The client drives steps (`POST /runs/:id/step`).** Easy, but execution then depends on the client staying connected.
