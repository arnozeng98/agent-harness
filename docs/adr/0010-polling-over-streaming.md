# 10. Polling instead of streaming for run progress

- Status: Accepted
- Date: 2026-12-25

## Context

The UI and CLI need near-real-time progress: new trace events, approval prompts, the final answer. Execution happens in a Durable Object, decoupled from the client's request ([ADR-0003](0003-durable-object-per-run.md)).

## Decision

Clients poll:

- the UI calls `GET /api/runs/:id` every 1.5 s;
- the CLI polls every 1 s;
- `GET /api/runs/:id/events?after=<seq>` supports incremental fetches.

Polling stops once the run reaches a terminal state. The run list refreshes every 5 s.

## Consequences

- This is simple, stateless, cache-friendly, works through any proxy, and survives Worker restarts with no reconnection logic.
- Ordered `seq` numbers make incremental fetches exact.
- Progress appears with up to about 1.5 s of delay, and polling sends some redundant requests. LLM tokens are not streamed.

## Alternatives considered

- **Server-Sent Events from the Worker.** The request would have to stay open while execution happens elsewhere, so it would still poll D1 or need a pub/sub.
- **WebSockets on the Durable Object** (hibernation API). This is the best UX and is listed as a future improvement. It adds connection management and a second protocol for a modest gain at current scale.
