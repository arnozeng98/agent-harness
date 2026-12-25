# Agent Harness: Design Report

Live demo: **https://agent-harness.arnozeng.com** · Code: https://github.com/arnozeng98/agent-harness

Companion documents:

- [Technical specification (TSD)](tsd.md)
- [Architecture decision records](adr/README.md)
- [draw.io architecture diagrams](architecture.drawio)

## 1. Goal and scope

This project builds a production-style **agent harness** for an operations assistant. The focus is on the
execution framework around the LLM, not on prompting tricks. It covers:

- the agent loop and its state,
- tool contracts and validation,
- error handling and safety controls (approvals, limits),
- observability and testing.

| Requirement (PRD)                                 | Where / how                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Accept an objective via API or CLI                | `POST /api/runs`, web UI, `npm run cli -- "<objective>"`                                      |
| LLM–tool execution loop                           | `AgentHarness.step()` in `src/worker/harness/harness.ts`, driven by a Durable Object          |
| Validate tool inputs and outputs                  | Zod input/output schemas per tool; JSON Schema exported to the LLM                            |
| Agent state and execution history                 | D1 tables `runs`, `messages`, `events`, `approvals`                                           |
| Tool errors, timeouts, retries, malformed output  | Error taxonomy + `withTimeout` / `withRetry`; malformed LLM output is fed back or fails the run |
| Prevent infinite loops                            | Step limit, active-time budget, identical-call loop guard, malformed-response budget         |
| Approval before `create_incident`                 | `requiresApproval` flag → run pauses in `awaiting_approval` until a human decides             |
| Logs / traces per execution                       | Persisted trace events (UI timeline + API) and structured JSON logs in Workers Logs           |
| Tests                                             | 64 Vitest tests: unit, HTTP API, and D1 integration (Miniflare/workerd)                       |

## 2. Technology stack

| Layer          | Choice                                                    | Why                                                                                      |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Runtime        | Cloudflare Workers (TypeScript)                           | Global edge deployment, zero server ops, one deployable for API + static UI              |
| Orchestration  | Durable Objects (one per run, alarm-driven)               | Durable background execution, single-writer per run, built-in retry of failed alarms     |
| Database       | Cloudflare D1 (SQLite)                                    | Relational state and history with SQL constraints for idempotency and concurrency        |
| API            | Hono                                                      | Small, fast router built for Workers                                                     |
| Validation     | Zod 4                                                     | One schema gives runtime validation, TypeScript types and the JSON Schema sent to the LLM |
| LLM            | Any OpenAI-compatible Chat Completions API (DeepSeek by default) | Provider-agnostic; reliable function calling                                     |
| Frontend       | React 19 + Vite, served as Workers static assets          | Single-page app on the same origin as the API (no CORS)                                  |
| Tests          | Vitest + Miniflare (real workerd and D1)                  | Fast unit tests plus integration tests against the real runtime                          |

## 3. Architecture

```mermaid
flowchart LR
  UI[React SPA] -- REST --> API
  CLI[CLI] -- REST --> API
  subgraph Worker[Cloudflare Worker]
    API[Hono API /api/*]
    DO[RunExecutor Durable Object<br/>one per run, alarm loop]
    H[AgentHarness<br/>state machine]
  end
  API -- schedule / resume --> DO
  DO -- step() --> H
  H -- chat + tools --> LLM[(OpenAI-compatible LLM)]
  H -- tools --> T[Tool registry<br/>search_knowledge_base · get_service_status · create_incident]
  H <--> D1[(D1: runs · messages · events · approvals<br/>kb_documents · services · incidents)]
  T <--> D1
```

The harness core (`src/worker/harness`) knows nothing about Cloudflare. It depends on four interfaces:
`RunStore`, `LLMProvider`, `ToolRegistry`/`OpsData`, and a `Logger`. Production code injects D1 and
DeepSeek implementations. The tests inject in-memory stores and a scripted LLM.

### 3.1 Execution model

1. `POST /api/runs` validates the input, creates the run (status `running`) with the system and user
   messages, then asks the run's Durable Object to schedule an alarm. The API returns `202` immediately.
2. Each alarm calls `harness.step(runId)` **once** and reschedules itself while the outcome is `continue`.
   A step is either:
   - **one LLM call**: the response is validated, and the assistant message plus requested tool calls
     are persisted; or
   - **execution of the pending tool calls** from the last assistant message: each is validated,
     approval-gated, retried and timed out, and every result is persisted as a `tool` message.
3. Nothing is held in memory between steps. Every step reloads state from D1, so a run survives
   restarts and can pause indefinitely.
4. If a step throws unexpectedly (for example, a D1 hiccup), the alarm is retried by the platform with
   backoff. After 3 retries the run is marked `failed` (`EXECUTOR_ERROR`).

### 3.2 Run state machine

```mermaid
stateDiagram-v2
  [*] --> running
  running --> running: LLM step / tool step
  running --> awaiting_approval: tool requires approval
  awaiting_approval --> running: approve / reject
  running --> completed: final answer
  running --> failed: fatal LLM error / too many malformed responses / executor error
  running --> limit_exceeded: max steps / time budget
  running --> cancelled: user cancel
  awaiting_approval --> cancelled: user cancel
```

All status transitions use **conditional updates** (`UPDATE … WHERE status IN (…)`). For example, a
cancel that races with a running step always wins, and the step notices and stops.

## 4. Database design (D1)

| Table          | Purpose                                         | Key columns / constraints                                                                         |
| -------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `runs`         | Agent state (one row per objective)             | `status` (CHECK), `step_count`, `max_steps`, `active_ms`, `max_duration_ms`, `malformed_count`, token usage, `final_answer`, `error_code` |
| `messages`     | LLM conversation, used to rebuild context each step | PK `(run_id, seq)`; `role`, `content`, `tool_calls_json`, `tool_call_id`, `reasoning_content` |
| `events`       | Append-only execution trace                     | PK `(run_id, seq)`; `type`, `level`, `summary`, `data_json`, `duration_ms`                       |
| `approvals`    | Human-in-the-loop decisions                     | `UNIQUE(run_id, tool_call_id)`; `status` pending/approved/rejected; `args_json`, `comment`        |
| `services`     | Mock status API data                            | Status, latency, error rate, owner, dependencies, `simulate` fault injection (`flaky`/`timeout`)  |
| `kb_documents` | Mock knowledge base (runbooks, policies)        | `title`, `category`, `tags`, `content`                                                            |
| `incidents`    | Mock incident tracker                           | `UNIQUE(idempotency_key)` where the key is `runId:toolCallId`, so one approved call creates exactly one incident |

Sequence numbers are allocated atomically inside the INSERT
(`SELECT COALESCE(MAX(seq),0)+1 … WHERE run_id = ?`), so the trace has no gaps or duplicates.

## 5. Tool integration and validation

Each tool is declared once with `defineTool({ name, description, input, output, requiresApproval, timeoutMs?, maxRetries?, execute })`:

- **Input**: the raw arguments go through `JSON.parse` and then a strict Zod schema (unknown keys are
  rejected, strings trimmed, defaults applied). The same schema is converted to JSON Schema for the
  LLM's `tools` parameter.
- **Output**: the tool's return value is validated against its output schema. A violation becomes
  `TOOL_OUTPUT_INVALID`; it is not retried and is reported to the LLM. This protects the model from
  corrupted upstream data.
- **Results** are sent back to the LLM as `{ ok: true, result }` or `{ ok: false, error: { code, message } }`
  and truncated to 8 KB.

| Tool                    | Behaviour                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `search_knowledge_base` | Keyword relevance over 12 runbooks/policies (tags > title > body), top 1–5 documents with full text.                       |
| `get_service_status`    | Reads 9 mock services. Unknown slug → `SERVICE_NOT_FOUND` with the list of valid names. `payments-api` fails its first attempt (shows retry); `legacy-billing` hangs (shows timeout). |
| `create_incident`       | **Requires approval.** Idempotent per tool call. Validates title (5–120), description (10–2000) and severity enum.          |

## 6. Error handling and safety controls

| Failure                                   | Handling                                                                                                          |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Tool transient error / timeout            | Up to `TOOL_MAX_RETRIES` retries with exponential backoff; each attempt is bounded by `TOOL_TIMEOUT_MS` (AbortSignal plus a hard race). After the last attempt the error goes back to the LLM. |
| Tool permanent error (not found, …)       | No retry; the structured error goes to the LLM so it can correct itself.                                          |
| LLM HTTP 408/429/5xx, network, timeout    | Retried (`LLM_MAX_RETRIES`, backoff). Exhausted → run `failed` (`LLM_TIMEOUT`, `LLM_HTTP_503`, …).               |
| LLM HTTP 4xx (e.g. bad key)               | Fails fast, no retry.                                                                                             |
| Malformed LLM response body               | Zod-validated: non-JSON or wrong shape → `MalformedLLMResponseError`, retried.                                    |
| Malformed tool call (bad JSON, unknown tool, invalid args, empty reply) | Not executed; a structured error is returned to the LLM (or a nudge for empty replies), and `malformed_count` is incremented. Above `MAX_MALFORMED_RESPONSES` → `failed`. |
| Infinite loops                            | `max_steps` (LLM calls), `max_duration_ms` (active execution time, excluding time waiting for a human), and a loop guard that blocks a 3rd identical tool call. |
| Dangerous side effects                    | `requiresApproval` tools pause the run; the exact validated arguments are shown to the human; rejection is reported to the LLM with the reason. |
| Duplicate side effects                    | Harness-generated unique tool-call ids, `UNIQUE(run_id, tool_call_id)` approvals, and idempotency keys on incidents. |
| Concurrency                               | One Durable Object per run (single writer) plus conditional status updates.                                       |
| Abuse of the public endpoint              | Optional `ACCESS_TOKEN` bearer auth; input size limits; per-run limits capped server-side (`maxSteps` ≤ 20, `maxDurationMs` ≤ 10 min). |

## 7. Observability

- **Trace events** (`events` table) for every run: `run_started`, `llm_call` (content, tool calls,
  token usage, latency), `tool_call` (input, output, attempts, latency), `tool_attempt_failed`,
  `tool_error`, `validation_error`, `guard_triggered`, `approval_requested/decided`, and the terminal
  events. They are exposed via `GET /api/runs/:id` and `/events?after=` and rendered as an expandable
  timeline in the UI and CLI.
- **Structured JSON logs** for every event and HTTP request (`run_id`, `seq`, `event`, `duration_ms`,
  `request_id`). These are indexed by Cloudflare Workers Logs (`observability.enabled`).
- **Run metrics** on the run row: steps, active time, token usage, malformed count.

## 8. Testing

`npm test` runs 64 tests in about 1 s:

- `tests/harness.test.ts`: success path, provider id re-keying, non-retryable/transient/timeout tool
  failures, output validation, four malformed-call variants, empty replies, the malformed budget,
  LLM retry, fail-fast and timeout, approval pause/approve/reject/guards/cancel, step limit, time
  limit, loop guard.
- `tests/api.test.ts`: HTTP contract (202/400/404/409/503), the approval flow over HTTP, cancel,
  `ACCESS_TOKEN` enforcement.
- `tests/llm.test.ts`: the OpenAI-compatible adapter's wire format, error classification and
  malformed-body detection.
- `tests/tools.test.ts`: knowledge-base ranking and input schemas.
- `tests/d1.test.ts`: migrations, seed and the full approval loop on **real D1** (workerd via
  Miniflare), plus idempotency and conditional updates.

There is also a manual end-to-end check that runs the real Worker, Durable Object and local D1 against
the bundled mock LLM: `npm run dev:mock`, then use the CLI.

## 9. Environment variables

| Name                      | Kind    | Default                              | Description                                         |
| ------------------------- | ------- | ------------------------------------ | --------------------------------------------------- |
| `LLM_API_KEY`             | secret  | (required)                           | API key of the OpenAI-compatible endpoint           |
| `ACCESS_TOKEN`            | secret  | (unset → auth disabled)              | Bearer token required for `/api/*` except `/api/health` |
| `LLM_BASE_URL`            | var     | `https://api.deepseek.com`           | Any OpenAI-compatible base URL                      |
| `LLM_MODEL`               | var     | `deepseek-flash`                     | Model name                                          |
| `LLM_EXTRA_BODY`          | var     | `{"thinking":{"type":"disabled"}}`   | Provider-specific request fields (JSON)             |
| `LLM_TIMEOUT_MS`          | var     | `60000`                              | Per LLM call                                        |
| `LLM_MAX_RETRIES`         | var     | `2`                                  | Retries for transient LLM errors                    |
| `TOOL_TIMEOUT_MS`         | var     | `3000`                               | Per tool attempt                                    |
| `TOOL_MAX_RETRIES`        | var     | `2`                                  | Retries for transient tool errors                   |
| `MAX_STEPS`               | var     | `8`                                  | Default LLM-step limit per run                      |
| `MAX_RUN_DURATION_MS`     | var     | `180000`                             | Default active-time budget per run                  |
| `MAX_MALFORMED_RESPONSES` | var     | `3`                                  | Malformed LLM outputs tolerated per run             |

## 10. Postman collection

[`docs/agent-harness.postman_collection.json`](./agent-harness.postman_collection.json): import it into
Postman and set `baseUrl`. The "Create run" requests store `runId`, and "Get run" stores the pending
`approvalId`, so the approval flow can be clicked through in order.

## 11. Limitations

- **Polling, not streaming.** The UI and CLI poll every 1–1.5 s; LLM tokens are not streamed.
- **One LLM call per alarm.** This is simple and durable, but adds a little scheduling latency per step.
- **Keyword search.** The knowledge base uses simple term scoring, not semantic retrieval.
- **No multi-user identity.** A single shared token (when enabled) gates the API; approvals are not
  attributed to individual users, and there is no RBAC for who may approve.
- **No rate limiting or quotas** beyond per-run limits; a public deployment could burn LLM credits
  (mitigated by `ACCESS_TOKEN`).
- **Approvals do not expire**, and there are no notifications (Slack/email) when one is pending.
- **Context growth.** Full conversation history is sent each step, with no summarisation or windowing
  for very long runs.
- **Mock tools.** The external systems are simulated in D1, with deterministic fault injection.
- **Tool-execution idempotency** is guaranteed for `create_incident`. Read-only tools may re-execute
  after a crash between execution and persistence, which is harmless.

## 12. Future improvements

1. Stream events to the UI over Server-Sent Events or WebSockets from the Durable Object; stream LLM tokens.
2. Real authentication (Cloudflare Access / OAuth), per-user audit trail on approvals, and RBAC
   (for example, only on-call can approve `critical`).
3. Per-IP and per-user rate limiting (Workers Rate Limiting binding) and token/cost budgets per run.
4. Policy engine for approvals: auto-approve low-risk calls, require two approvers for `critical`,
   approval TTL with automatic rejection, Slack approval buttons.
5. Semantic knowledge-base search with Workers AI embeddings and Vectorize.
6. Context management: summarise old turns, cap tool-result size per model context window.
7. OpenTelemetry export of traces (spans per step/tool) to an external APM; dashboards for latency,
   error rate and token usage per tool and model.
8. Evaluation harness: a dataset of objectives with expected tool sequences, run against several
   models in CI.
9. Pluggable real integrations (PagerDuty/Jira for incidents, Statuspage/Prometheus for status,
   Confluence for docs) behind the same `OpsData` interface.
10. Model fallback chain (primary → secondary provider) and a circuit breaker on repeated provider failures.
