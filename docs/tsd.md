# Technical Specification Document (TSD): Agent Harness

| Field    | Value                                                                    |
| -------- | ------------------------------------------------------------------------ |
| System   | Agent Harness for an operations assistant                                 |
| Version  | 1.0                                                                       |
| Status   | Implemented, deployed to https://agent-harness.arnozeng.com               |
| Related  | [PRD](prd.md) · [Design report](report.md) · [ADRs](adr/README.md) · [Architecture diagrams (draw.io)](architecture.drawio) · [Postman collection](agent-harness.postman_collection.json) |

## 1. Purpose and scope

This document specifies how the Agent Harness is built. It covers:

- components and their interfaces;
- the execution algorithm and the state model;
- the data model, API, and tool contracts;
- error semantics, safety controls, observability, configuration, testing, and operations.

It is the reference for implementing changes. Design rationale lives in the [ADRs](adr/README.md).

**In scope:** accepting an objective (API, UI, CLI); the LLM-tool loop; validation; persisted state and history; failure handling; execution limits; human approval for `create_incident`; tracing; and tests.

**Out of scope:** real external integrations (the tools hit mock systems stored in D1), multi-tenant identity and RBAC, and streaming responses.

### 1.1 Terminology

| Term          | Meaning                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| Run           | One execution of the agent for one user objective (row in `runs`).                                       |
| Step          | One unit of work on a run: **either** one LLM call **or** execution of the pending tool-call batch.      |
| LLM step      | A step that calls the LLM; counted against `max_steps`.                                                  |
| Tool call     | A function call requested by the LLM. The harness gives it a unique id.                                  |
| Approval      | A human decision (approve or reject) bound to one tool call of a tool with `requiresApproval = true`.    |
| Trace event   | An append-only record of something that happened in a run (row in `events`).                            |
| Active time   | Wall time spent executing steps. Time waiting for a human is excluded.                                   |
| Malformed output | An LLM response the harness cannot act on: invalid JSON arguments, unknown tool, schema-invalid arguments, empty reply, or a non-conforming response body. |

## 2. Requirements and traceability

### 2.1 Functional requirements

| ID    | Requirement (from PRD)                                    | Implementation                                                                 | Verified by |
| ----- | --------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------- |
| FR-1  | Accept a user objective through an API or CLI             | `POST /api/runs` (`src/worker/app.ts`), web UI, `cli/agent.ts`                 | `tests/api.test.ts`, manual end-to-end |
| FR-2  | LLM–tool execution loop                                   | `AgentHarness.step()` (`src/worker/harness/harness.ts`), `RunExecutor` DO       | `tests/harness.test.ts` › successful execution |
| FR-3  | Validate tool inputs and outputs                          | Zod `input`/`output` per tool (`src/worker/tools/*`); `invokeTool`             | harness › malformed / output validation; `tests/tools.test.ts` |
| FR-4  | Maintain agent state and execution history                | D1 `runs`, `messages`, `events`, `approvals` (`migrations/0001_init.sql`)      | `tests/d1.test.ts` |
| FR-5  | Handle tool errors, timeouts, retries, malformed LLM output | `withTimeout`, `withRetry`, error taxonomy (`src/worker/harness/errors.ts`)   | harness › tool failures, malformed LLM responses, LLM errors; `tests/llm.test.ts` |
| FR-6  | Prevent infinite loops with step or time limits           | `max_steps`, `max_duration_ms`, loop guard, malformed budget                   | harness › execution limits |
| FR-7  | Require user approval before `create_incident`            | `requiresApproval` gate → `awaiting_approval`; `POST …/approvals/:id`          | harness › approval; api › approval flow; d1 › full loop |
| FR-8  | Produce logs or traces for each execution                 | `events` table, `GET /api/runs/:id`, UI timeline, structured JSON logs         | api › trace; d1 › event sequence |
| FR-9  | Tests for important success and failure cases             | `tests/*.test.ts` (67 tests)                                                    | `npm test`, CI |

### 2.2 Non-functional requirements

| ID     | Requirement                                                                                          | How it is met |
| ------ | ---------------------------------------------------------------------------------------------------- | ------------- |
| NFR-1  | **Durability**: a run survives client disconnects and process restarts                              | Background execution in a Durable Object; all state in D1, reloaded every step |
| NFR-2  | **Consistency**: no concurrent execution of the same run; cancel always wins                         | One DO per run (single writer) plus conditional `UPDATE … WHERE status IN (…)` |
| NFR-3  | **Safety**: no side effect without approval; no duplicate side effects                               | Approval gate; harness-generated tool-call ids; `UNIQUE(idempotency_key)` |
| NFR-4  | **Bounded cost/latency** per run                                                                     | Step limit (default 8, at most 20), active-time budget (default 180 s, at most 600 s), per-call timeouts, bounded retries |
| NFR-5  | **Observability**: every decision is reconstructable                                                 | Ordered trace events with payloads and durations; JSON logs indexed by Workers Logs |
| NFR-6  | **Portability**: the core does not depend on Cloudflare or the LLM vendor                            | `AgentHarness` depends only on the `RunStore`, `LLMProvider`, `ToolRegistry`, `OpsData`, and `Logger` interfaces |
| NFR-7  | **Testability**: deterministic tests without network or API keys                                     | `ScriptedLLM`, in-memory stores, injectable clock and sleep, Miniflare D1 |
| NFR-8  | **Security**: secrets never in code or logs; optional access control                                 | Wrangler secrets / `.dev.vars` (gitignored); optional `ACCESS_TOKEN` bearer auth |

## 3. System overview

See [architecture.drawio](architecture.drawio) (pages: *System architecture*, *Agent step flow*, *Run state machine*, *Data model*; PNG/SVG in [images/](images)).

![System architecture](images/architecture.png)

```
Browser SPA / CLI / Postman ──HTTPS──► Worker (Hono /api/*, static assets)
                                           │  schedule(runId) (DO RPC)
                                           ▼
                                  RunExecutor Durable Object (one per run)
                                           │  alarm → AgentHarness.step(runId)
                         ┌─────────────────┼─────────────────────┐
                         ▼                 ▼                     ▼
                LLM provider (HTTPS)   Tool registry ──► D1 mock systems
                                           │
                                           ▼
                        D1: runs · messages · events · approvals
```

| Component         | Location                              | Responsibility |
| ----------------- | ------------------------------------- | -------------- |
| HTTP API          | `src/worker/app.ts`                   | Routing, request validation, auth, error mapping, access logs |
| Service wiring    | `src/worker/services.ts`              | Parses env into `AppConfig`; builds the D1 stores, LLM provider, tools, and harness |
| RunExecutor       | `src/worker/executor.ts`              | Durable Object; drives one `step()` per alarm; handles platform retry |
| AgentHarness      | `src/worker/harness/harness.ts`       | Execution state machine, guards, approval, tracing |
| Retry/timeout     | `src/worker/harness/retry.ts`         | `withTimeout(label, ms, fn(signal))`, `withRetry(fn(attempt), opts)` |
| Errors            | `src/worker/harness/errors.ts`        | Error taxonomy with `code` and `retryable` |
| LLM provider      | `src/worker/llm/openai.ts`            | OpenAI-compatible chat completions; response schema validation |
| Tools             | `src/worker/tools/*`                  | Tool contracts and implementations; JSON Schema export |
| Stores            | `src/worker/data/*`                   | D1 and in-memory `RunStore` / `OpsData` |
| Web UI            | `src/web/*`                           | Objective form, run list, run timeline, approval card, mock-data browser |
| CLI               | `cli/agent.ts`                        | Submit/attach, live trace, interactive approval, exit code |

## 4. Execution model

### 4.1 Lifecycle

1. **Create.** `POST /api/runs` validates the body, then `AgentHarness.startRun()`:
   - inserts the run (`status = running`) together with the system and user messages;
   - emits `run_started`.

   The API then calls `RunExecutor.schedule(runId)`, which stores the run id and sets an alarm for *now*, and returns `202 { run }`.
2. **Drive.** `RunExecutor.alarm()` calls `harness.step(runId)`:
   - `continue` → `setAlarm(now)`;
   - `paused` or `finished` → no alarm.
3. **Pause/resume.** When a gated tool is reached, the step sets `awaiting_approval` and returns `paused`. `POST /approvals/:id` records the decision, sets the run back to `running`, and calls `schedule()` again.
4. **Recover.**
   - If a step throws, the platform retries the alarm with backoff. After 3 retries the run is failed with `EXECUTOR_ERROR`.
   - `POST /runs/:id/resume` re-schedules a `running` run whose alarm was lost.

### 4.2 Step algorithm

```text
step(runId):
  run ← store.getRun(runId)                       # NotFound → throw
  if run.status = awaiting_approval → return paused
  if run.status ≠ running           → return finished
  counters ← {stepCount, malformedCount, promptTokens, completionTokens}
  try:
    messages ← store.getMessages(runId)
    if run.activeMs ≥ run.maxDurationMs → limitReached(MAX_DURATION_EXCEEDED)
    pending  ← unanswered tool calls of the LAST assistant message
    if pending ≠ ∅:
        outcome ← executeToolCalls(pending)        # may return paused/finished
        if outcome ≠ continue → return outcome
        if malformedCount > MAX_MALFORMED → finish(failed, TOO_MANY_MALFORMED_RESPONSES)
        return continue
    if run.stepCount ≥ run.maxSteps → limitReached(MAX_STEPS_EXCEEDED)
    response ← callLLM(messages)                   # timeout + retry; on final error → finish(failed, code)
    stepCount++ ; tokens += usage
    if response.toolCalls ≠ ∅: append assistant(toolCalls re-keyed) ; return continue
    if trim(response.content) ≠ "": append assistant(content) ; finish(completed, finalAnswer)
    malformedCount++ ; emit llm_malformed
    if malformedCount > MAX_MALFORMED → finish(failed, TOO_MANY_MALFORMED_RESPONSES)
    append user("Your previous response was empty…") ; return continue
  finally:
    store.updateRun(counters, activeMs += elapsed)

executeToolCalls(pending):
  for call in pending (in order):
    if run no longer running → return paused|finished
    tool ← registry[call.name]                        else respond UNKNOWN_TOOL, malformed++
    args ← JSON.parse(call.arguments)                 else respond INVALID_JSON, malformed++
    input ← tool.input.safeParse(args)                else respond INVALID_ARGUMENTS(issues), malformed++
    if identical (name, args) already requested ≥ maxIdenticalToolCalls → respond REPEATED_TOOL_CALL (guard)
    if tool.requiresApproval:
        a ← approvals[run, call.id]
        none/pending → create approval, emit approval_requested, status running→awaiting_approval, return paused
        rejected     → respond APPROVAL_REJECTED(+comment); continue
    respond invokeTool(call, input)                   # withRetry(withTimeout(execute → output.safeParse))
  return continue

limitReached(code):                                   # ADR-0012
  if wrapUpOnLimit:
    answer unexecuted tool calls with {ok:false, NOT_EXECUTED}
    reply ← LLM(messages + "answer from what you have", tool_choice = "none", timeout = wrapUpTimeoutMs, no retry)
    emit llm_call{wrapUp} | llm_error{wrapUp}         # a failed wrap-up never fails the run
  finish(limit_exceeded, code, finalAnswer = reply.content?)   # event level warn
```

Invariants:

- **I-1.** A tool call is executed only after its arguments pass schema validation and, for gated tools, only after an `approved` approval exists for exactly that call id.
- **I-2.** Each pending tool call receives exactly one `tool` message, which is persisted before the next call is processed (crash-safe progress).
- **I-3.** All transitions out of `running` / `awaiting_approval` are conditional updates. A step whose conditional update fails stops without side effects on status.
- **I-4.** Counters (`step_count`, tokens, `malformed_count`, `active_ms`) are written in the same UPDATE as every terminal or paused transition.
- **I-5.** Tool-call ids are generated by the harness (`call_<step>_<index>_<rand>`) and are unique within a run.

### 4.3 Run state machine

| From                | Event                                    | To                  | Guard / side effect |
| ------------------- | ---------------------------------------- | ------------------- | ------------------- |
| (none)              | `POST /runs`                             | `running`           | Input valid, LLM configured |
| `running`           | LLM returns tool calls / tool batch done | `running`           | — |
| `running`           | Gated tool reached                       | `awaiting_approval` | Approval row created (pending) |
| `awaiting_approval` | Approve / reject                         | `running`           | Approval pending → decided; run re-scheduled |
| `running`           | Non-empty final answer                   | `completed`         | `final_answer` stored |
| `running`           | LLM fatal error / retries exhausted      | `failed`            | `error_code` = `LLM_*` |
| `running`           | Malformed count > budget                 | `failed`            | `TOO_MANY_MALFORMED_RESPONSES` |
| `running`, `awaiting_approval` | Executor retries exhausted    | `failed`            | `EXECUTOR_ERROR` |
| `running`           | `step_count ≥ max_steps` before LLM call | `limit_exceeded`    | `MAX_STEPS_EXCEEDED`; wrap-up call may store a partial `final_answer` |
| `running`           | `active_ms ≥ max_duration_ms`            | `limit_exceeded`    | `MAX_DURATION_EXCEEDED`; wrap-up call may store a partial `final_answer` |
| `running`, `awaiting_approval` | `POST /cancel`                | `cancelled`         | `CANCELLED` |

`completed`, `failed`, `limit_exceeded`, and `cancelled` are terminal.

## 5. Data model (D1 / SQLite)

Defined in [`migrations/0001_init.sql`](../migrations/0001_init.sql). All timestamps are ISO-8601 UTC strings.

### 5.1 `runs`

| Column              | Type    | Constraints / notes |
| ------------------- | ------- | ------------------- |
| `id`                | TEXT PK | UUID v4 |
| `objective`         | TEXT    | 3–2000 chars (validated by API) |
| `status`            | TEXT    | CHECK in run statuses |
| `model`             | TEXT    | LLM model used |
| `step_count`        | INTEGER | LLM steps consumed |
| `max_steps`         | INTEGER | Per-run limit (default `MAX_STEPS`, at most 20) |
| `max_duration_ms`   | INTEGER | Per-run active-time budget (default `MAX_RUN_DURATION_MS`, at most 600000) |
| `active_ms`         | INTEGER | Accumulated step execution time |
| `malformed_count`   | INTEGER | Malformed LLM outputs so far |
| `prompt_tokens`, `completion_tokens` | INTEGER | Usage reported by the provider |
| `final_answer`      | TEXT    | Set on `completed`; best-effort partial answer on `limit_exceeded` |
| `error_code`, `error_message` | TEXT | Set on `failed` / `limit_exceeded` / `cancelled` |
| `created_at`, `updated_at`, `completed_at` | TEXT | Index on `created_at DESC` (list and pagination) |

### 5.2 `messages`

LLM conversation in OpenAI chat format, replayed on every LLM step. PK `(run_id, seq)`; `seq` is allocated atomically with `COALESCE(MAX(seq),0)+1`.

| Column              | Notes |
| ------------------- | ----- |
| `role`              | `system` \| `user` \| `assistant` \| `tool` |
| `content`           | Text; for `tool` it is the JSON result envelope |
| `tool_calls_json`   | Assistant tool calls `[{id,name,arguments}]` |
| `tool_call_id`      | For `tool` messages |
| `reasoning_content` | Provider reasoning, echoed back on later calls (required by DeepSeek thinking mode) |

### 5.3 `events`

Append-only trace. PK `(run_id, seq)` with atomic `seq`.

| Column        | Notes |
| ------------- | ----- |
| `type`        | See §9.1 |
| `level`       | `info` \| `warn` \| `error` |
| `summary`     | Human-readable one-liner |
| `data_json`   | Structured payload (inputs, outputs, usage, error codes, attempts) |
| `duration_ms` | For timed operations (LLM calls, tool calls) |

### 5.4 `approvals`

| Column                     | Notes |
| -------------------------- | ----- |
| `id`                       | UUID |
| `run_id`, `tool_call_id`   | `UNIQUE(run_id, tool_call_id)`: one decision per tool call |
| `tool_name`, `args_json`   | The exact validated arguments shown to the human |
| `status`                   | `pending` → `approved` \| `rejected` (transition only from `pending`) |
| `comment`, `decided_at`    | Optional reviewer comment (passed to the LLM on rejection) |

### 5.5 Mock external systems

| Table          | Key                                          | Purpose |
| -------------- | -------------------------------------------- | ------- |
| `services`     | `name`                                       | Status API data. `simulate ∈ {none, flaky, timeout}` injects faults. |
| `kb_documents` | `id`                                         | Runbooks and policies (`tags` stored as a JSON array). |
| `incidents`    | `id` (`INC-XXXXXXXX`), `UNIQUE(idempotency_key)` | Incident tracker. The key is `runId:toolCallId`. |

Seed data: [`data/services.json`](../data/services.json) (9 services) and [`data/kb_documents.json`](../data/kb_documents.json) (12 documents). `scripts/build-seed.ts` turns them into idempotent `INSERT OR REPLACE` SQL.

## 6. API specification

Base path `/api`. JSON in and out.

**Errors** use the envelope `{"error":{"code","message","details?","requestId"}}`. Every response carries an `x-request-id` header.

**Authentication:** if the `ACCESS_TOKEN` secret is set, every route except `/api/health` requires `Authorization: Bearer <token>` (or `x-access-token`).

| Method & path | Request | Success | Errors |
| ------------- | ------- | ------- | ------ |
| `GET /health` | — | `200 {ok, model, llmConfigured, authEnabled}` | — |
| `GET /config` | — | `200 {model, defaults, limits, harness}` | 401 |
| `GET /tools` | — | `200 {tools: ToolInfo[]}` (name, description, requiresApproval, timeoutMs, maxRetries, inputSchema) | 401 |
| `POST /runs` | `{objective: string(3..2000), maxSteps?: int(1..20), maxDurationMs?: int(1000..600000)}`, strict | `202 {run}` | 400 `INVALID_JSON` / `VALIDATION_ERROR`; 503 `LLM_NOT_CONFIGURED`; 401 |
| `GET /runs?limit=1..100&before=<createdAt>` | — | `200 {runs, nextCursor}` | 401 |
| `GET /runs/:id` | — | `200 {run, events, approvals}` | 404 |
| `GET /runs/:id/events?after=<seq>` | — | `200 {run, events}` (events with `seq > after`) | 404 |
| `GET /runs/:id/messages` | — | `200 {messages}` | 404 |
| `POST /runs/:id/approvals/:approvalId` | `{decision: "approve"\|"reject", comment?: string(≤500)}`, strict | `200 {approval}`; run re-scheduled | 400; 404 (unknown run, or approval not in this run); 409 `CONFLICT` (already decided, or run not awaiting approval) |
| `POST /runs/:id/cancel` | — | `200 {run}` | 404; 409 (already terminal) |
| `POST /runs/:id/resume` | — | `202 {run}` | 404; 409 (not `running`) |
| `GET /services`, `GET /kb`, `GET /incidents` | — | `200 {services}` / `{documents}` / `{incidents}` | 401 |

HTTP status mapping: `HttpError` uses its own status; `HarnessError` maps `NOT_FOUND` → 404 and `CONFLICT` → 409; anything else becomes 500 `INTERNAL_ERROR`, which is logged with its stack and never leaked to the client.

## 7. LLM integration

- **Contract:** `LLMProvider.chat({messages, tools, signal}) → {content, toolCalls[], reasoningContent, finishReason, usage}`.
- **Adapter:** `OpenAICompatibleProvider` sends `POST {LLM_BASE_URL}/chat/completions` with:
  - `model`, `messages`, `tools` (JSON Schema), `tool_choice: "auto"`, `temperature: 0.2`;
  - `LLM_EXTRA_BODY` merged in. The default is `{"thinking":{"type":"disabled"}}` for DeepSeek.
- **Response validation (Zod):** `choices[0].message.{content?, reasoning_content?, tool_calls?[{id, function{name, arguments:string}}]}`, plus optional `usage`.
- **Error classification:**

| Condition                                  | Error                         | Retryable |
| ------------------------------------------ | ----------------------------- | --------- |
| Network failure                            | `LLM_NETWORK_ERROR`           | yes |
| HTTP 408, 429, 5xx                         | `LLM_HTTP_<status>`           | yes |
| Other HTTP 4xx (e.g. 400, 401)             | `LLM_HTTP_<status>`           | no |
| Body is not JSON, or fails the schema      | `LLM_MALFORMED_RESPONSE`      | yes (also counted as malformed) |
| No response within `LLM_TIMEOUT_MS`        | `TIMEOUT` → run error `LLM_TIMEOUT` | yes |

- **Retry policy:** up to `LLM_MAX_RETRIES` retries; backoff of 1 s, then 2 s, and so on.
- **System prompt** (`src/worker/harness/prompt.ts`):
  - check status before concluding;
  - cite knowledge-base document ids;
  - only create incidents per policy;
  - do not retry rejected calls or repeat identical calls;
  - answer in Markdown with these sections: Summary, Evidence, Recommended actions, Incident.

## 8. Tool specifications

**Common behaviour:**

- Arguments go through strict Zod parsing: unknown keys are rejected, strings trimmed, defaults applied.
- Each attempt is bounded by `TOOL_TIMEOUT_MS` (default 3000).
- Retryable errors (`TOOL_TRANSIENT`, `TIMEOUT`) are retried up to `TOOL_MAX_RETRIES` times (default 2), with backoff of 300 ms, then 600 ms.
- Output must pass the tool's output schema, otherwise the call fails with `TOOL_OUTPUT_INVALID`, which is not retried.
- The result returned to the LLM is `{"ok":true,"result":…}` or `{"ok":false,"error":{code,message,details?}}`, truncated to 8000 characters.

### 8.1 `search_knowledge_base`

| | |
| --- | --- |
| Input  | `{query: string(2..200, trimmed), limit?: int(1..5) = 3}` |
| Output | `{query, results: [{id, title, category, score>0, content}]}` |
| Logic  | Tokenises the query (lower-case, `[a-z0-9-]`, stop-words removed). Per document, for each term: +3 if it matches a tag, +2 if the title contains it, plus the number of body occurrences capped at 3. Results are sorted by score, then id. |
| Errors | None beyond validation. An empty `results` list is a valid answer. |

### 8.2 `get_service_status`

| | |
| --- | --- |
| Input  | `{service_name: /^[a-z0-9-]+$/ (1..64)}` |
| Output | `{service, displayName, status ∈ {operational, degraded, partial_outage, major_outage, maintenance}, statusMessage, latencyP95Ms ≥ 0, errorRate ∈ [0,1], uptime30d ∈ [0,100], ownerTeam, dependencies[], checkedAt}` |
| Errors | `SERVICE_NOT_FOUND` (not retryable; the message lists valid slugs). Fault injection: `flaky` throws `TOOL_TRANSIENT` on attempt 1; `timeout` never resolves, so the call ends in `TIMEOUT`. |

### 8.3 `create_incident` (requires approval)

| | |
| --- | --- |
| Input  | `{title: string(5..120), description: string(10..2000), severity ∈ {low, medium, high, critical}}` |
| Output | `{incidentId: /^INC-/, status: "open", title, severity, createdAt, deduplicated: boolean}` |
| Safety | Executes only after approval of the exact call. Idempotency key `runId:toolCallId`; a repeated execution returns the existing incident with `deduplicated: true`. |

## 9. Error handling and safety controls

### 9.1 Trace event catalogue

| Type                  | Level      | Emitted when |
| --------------------- | ---------- | ------------ |
| `run_started`         | info       | Run created (objective, limits, tools) |
| `llm_call`            | info       | Successful LLM call (step, attempt, content, tool calls, usage, duration) |
| `llm_error`           | warn/error | Failed LLM attempt (`willRetry` flag) |
| `llm_malformed`       | warn/error | Malformed provider body, or an empty reply |
| `tool_call`           | info       | Tool succeeded (input, output, attempts, duration) |
| `tool_attempt_failed` | warn       | Tool attempt failed and will be retried |
| `tool_error`          | error      | Tool failed after retries, or with a non-retryable error |
| `validation_error`    | warn/error | Malformed tool call (warn), or invalid tool output (error) |
| `guard_triggered`     | warn       | Loop guard blocked a repeated identical call |
| `approval_requested`  | warn       | Gated tool reached; run paused |
| `approval_decided`    | info/warn  | Human approved or rejected |
| `run_completed`       | info       | Final answer stored |
| `run_failed`          | error      | Run failed (code) |
| `limit_exceeded`      | warn       | Step or time limit reached (`data.partialAnswer` tells whether the wrap-up produced an answer) |
| `run_cancelled`       | warn       | User cancelled |

### 9.2 Error code catalogue

| Scope        | Codes |
| ------------ | ----- |
| API          | `INVALID_JSON`, `VALIDATION_ERROR`, `UNAUTHORIZED`, `NOT_FOUND`, `CONFLICT`, `LLM_NOT_CONFIGURED`, `INTERNAL_ERROR` |
| Run outcome  | `MAX_STEPS_EXCEEDED`, `MAX_DURATION_EXCEEDED`, `TOO_MANY_MALFORMED_RESPONSES`, `LLM_TIMEOUT`, `LLM_HTTP_<status>`, `LLM_NETWORK_ERROR`, `LLM_MALFORMED_RESPONSE`, `EXECUTOR_ERROR`, `CANCELLED` |
| Tool result (returned to the LLM) | `UNKNOWN_TOOL`, `INVALID_JSON`, `INVALID_ARGUMENTS`, `REPEATED_TOOL_CALL`, `APPROVAL_REJECTED`, `SERVICE_NOT_FOUND`, `TOOL_TRANSIENT`, `TIMEOUT`, `TOOL_OUTPUT_INVALID`, `INTERNAL_ERROR` |

### 9.3 Safety controls

| Threat                                   | Control |
| ---------------------------------------- | ------- |
| Side effect without consent              | `requiresApproval`; the approval is bound to one tool-call id and its validated arguments; decisions are final (`pending` → decided only once) |
| Duplicate incident (retry, crash, replay) | Harness-unique call ids, `UNIQUE(run_id, tool_call_id)` on approvals, `UNIQUE(idempotency_key)` on incidents |
| Infinite loop / runaway cost             | `max_steps`, `max_duration_ms`, per-call timeouts, bounded retries, identical-call guard, malformed budget, server-side caps on per-run overrides |
| Hanging dependency                       | `withTimeout` races the promise against a timer and also aborts via `AbortSignal` |
| Corrupted upstream data                  | Tool output schemas |
| Prompt injection via tool data           | Tool results are passed as data (`tool` role, JSON envelope); gated tools still require a human whatever the model decides |
| Concurrent mutation                      | One DO per run; conditional status updates; atomic `seq` allocation |
| Public abuse                             | Optional `ACCESS_TOKEN`; input length limits; capped per-run limits |
| Secret leakage                           | Secrets only in Wrangler secrets / `.dev.vars` (gitignored); never written to events or logs |

## 10. Observability

- **Trace:** the `events` table (§5.3, §9.1). It is exposed by `GET /runs/:id` and `/events?after=`, rendered as an expandable timeline in the UI, and streamed by the CLI.
- **Logs:** single-line JSON via `createConsoleLogger`. Fields: `level`, `message`, `ts`, `service`, `component`, `run_id`, `seq`, `event`, `duration_ms`, `data`, and for HTTP requests `request_id`, `method`, `path`, `status`. Workers Logs (`observability.enabled: true`, head sampling 1.0) indexes them.
- **Metrics on the run:** steps, active time, prompt/completion tokens, malformed count.

## 11. Configuration

Wrangler vars (`wrangler.jsonc`) are parsed with Zod. A missing or invalid value falls back to the default.

| Name | Default | Range / notes |
| ---- | ------- | ------------- |
| `LLM_BASE_URL` | `https://api.deepseek.com` | Any OpenAI-compatible endpoint |
| `LLM_MODEL` | `deepseek-flash` | |
| `LLM_EXTRA_BODY` | `{"thinking":{"type":"disabled"}}` | JSON object merged into the request |
| `LLM_TIMEOUT_MS` | 60000 | > 0 |
| `LLM_MAX_RETRIES` | 2 | 0–5 |
| `TOOL_TIMEOUT_MS` | 3000 | > 0 |
| `TOOL_MAX_RETRIES` | 2 | 0–5 |
| `MAX_STEPS` | 8 | Per-run override 1–20 |
| `MAX_RUN_DURATION_MS` | 180000 | Per-run override 1000–600000 |
| `MAX_MALFORMED_RESPONSES` | 3 | > 0 |

Fixed (code) defaults: wrap-up on limit enabled (timeout 30000 ms), identical-call limit 2, tool result cap 8000 characters, LLM retry base delay 1000 ms, tool retry base delay 300 ms, executor alarm retries 3.

Secrets: `LLM_API_KEY` (required), `ACCESS_TOKEN` (optional).

## 12. Testing strategy

| Suite | Scope | Technique |
| ----- | ----- | --------- |
| `tests/harness.test.ts` | Loop semantics, failures, approvals, limits, guards | `ScriptedLLM` + `MemoryRunStore`/`MemoryOpsData`, instant sleep, injectable clock |
| `tests/llm.test.ts` | Provider wire format and error classification | Fake `fetch` |
| `tests/tools.test.ts` | Ranking and input schemas | Pure functions |
| `tests/api.test.ts` | HTTP contract, approval over HTTP, auth | `app.request()` with in-memory services; executor runs inline |
| `tests/d1.test.ts` | SQL, migrations, idempotency, full loop on D1 | Miniflare (workerd + real D1) |

Tests are deterministic and need no network. CI (`.github/workflows/ci.yml`) runs typecheck, tests, and build on every push and pull request. In addition, there is a manual end-to-end path against the real Worker, Durable Object and local D1 (`npm run dev:mock` with a rule-based mock LLM), and production smoke tests with DeepSeek (§13.3).

## 13. Deployment and operations

### 13.1 Environments

| Env        | How | Data |
| ---------- | --- | ---- |
| Local      | `npm run dev` (or `dev:mock`) → `wrangler dev` + Vite | Local D1 (`.wrangler/state`) |
| Production | `npm run deploy` → Worker `agent-harness` on custom domain `agent-harness.arnozeng.com` | D1 `agent-harness` (APAC) |

### 13.2 Release procedure

1. `npm run check`, which runs typecheck and tests (CI runs the same checks).
2. If the schema changed, add `migrations/NNNN_*.sql`, then run `npm run db:setup:remote`. Migrations are forward-only, and the seed is idempotent.
3. `npm run deploy`. To roll back, run `wrangler rollback`, or redeploy the previous commit.

### 13.3 Smoke test (production)

Run `npm run cli -- --url https://agent-harness.arnozeng.com "<objective>"` with these four objectives:

1. "auth-service slow logins" → expect `completed`.
2. "notification-service down, open incident" → expect an approval prompt, then an incident.
3. "payments-api and legacy-billing" → expect a retry and a timeout in the trace.
4. Any objective with `--max-steps 1` → expect `MAX_STEPS_EXCEEDED` with a partial answer.

### 13.4 Runbook

| Symptom | Check | Action |
| ------- | ----- | ------ |
| Runs fail with `LLM_HTTP_401` | `GET /api/health` → `llmConfigured` | `wrangler secret put LLM_API_KEY` |
| Runs fail with `LLM_HTTP_402`/`429` | Provider balance and rate limit | Top up the provider account, or lower traffic |
| Run stuck in `running` | `GET /runs/:id/events` shows no progress | `POST /runs/:id/resume` |
| Run stuck in `awaiting_approval` | Pending approval | Approve, reject, or cancel |
| Errors in Worker | Workers Logs: filter `level = "error"` and `run_id` | Inspect the `stack` field; redeploy the fix |

## 14. Limitations

See [report.md §11–12](report.md#11-limitations) for the full list and the roadmap. The key items:

- polling instead of streaming;
- keyword search instead of semantic search;
- one shared access token, with no per-user identity;
- approvals do not expire;
- no LLM context compaction.
