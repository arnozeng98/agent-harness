# agent-harness

An **agent harness for an operations assistant**. It runs an LLM–tool loop with validated tools,
persistent state, retries and timeouts, human approval for risky actions, execution limits, and a full
trace for every run. It is deployed on Cloudflare Workers + Durable Objects + D1, with a React + Mantine
UI and a CLI.

**Live demo:** https://agent-harness.arnozeng.com

**Mock dataset:** [data.zip on OneDrive](https://1drv.ms/u/c/df68911c068015b1/IQBX3D-FpqWeS5waY5C070bnAWXFBdFbqRgGonJ_bBg6Is8?e=JoLyzP). It has the same content as [data/](data).

![System architecture](docs/images/architecture.png)

**Documentation:**

- [docs/report.md](docs/report.md): design report (approach, tech stack, DB design, safety controls, limitations, future work)
- [docs/tsd.md](docs/tsd.md): technical specification (requirements traceability, step algorithm, state machine, data model, API, tool contracts, error catalogue, operations)
- [docs/adr/](docs/adr/README.md): 12 architecture decision records, plus a slide deck ([agent-harness-adr.pptx](docs/adr/agent-harness-adr.pptx))
- [docs/architecture.drawio](docs/architecture.drawio): draw.io diagrams with four pages (system architecture, agent step flow, run state machine, data model). PNG and SVG exports are in [docs/images/](docs/images). The diagrams are generated from [scripts/diagrams/build.mjs](scripts/diagrams/build.mjs) with `npm run diagrams`, which requires the draw.io desktop app.
- [docs/agent-harness.postman_collection.json](docs/agent-harness.postman_collection.json): Postman collection

## Features

- **Agent loop as a persisted state machine.** Each step (one LLM call, or execution of the requested
  tool calls) loads state from D1 and saves it back. One Durable Object per run drives the steps in the
  background, so the browser can be closed.
- **Three mock tools**, defined with Zod input and output schemas: `search_knowledge_base`,
  `get_service_status`, and `create_incident` (**requires human approval**).
- **Failure handling:**
  - tool timeouts and retries with backoff;
  - LLM retries for 429/5xx/timeouts;
  - malformed LLM output (bad JSON, unknown tool, invalid arguments, empty reply) is fed back to the
    model, with a per-run budget.
- **Safety:**
  - limits on LLM steps and on active time per run. When a limit is hit, one tool-less wrap-up call
    still produces a clearly labelled *partial answer*;
  - a loop guard that blocks identical repeated calls;
  - the approval gate;
  - idempotent incident creation;
  - optional `ACCESS_TOKEN`.
- **Observability:** a per-run trace timeline (UI, CLI and API) plus structured JSON logs in Workers Logs.
- **67 tests:** unit, HTTP API, and D1 integration on real workerd.
- **UI:** built with [Mantine](https://mantine.dev) and [Tabler Icons](https://tabler.io/icons). It
  supports light and dark mode, and all dates and numbers are formatted in English.

## Quick start (local)

Prerequisites: Node.js ≥ 22.18. No Cloudflare account is needed for local development.

```bash
npm install
cp .dev.vars.example .dev.vars     # then set LLM_API_KEY (DeepSeek key from platform.deepseek.com)
npm run dev                        # local D1 + Worker on :8787 + UI on http://localhost:5173
```

**Without an API key**, `npm run dev:mock` starts a bundled rule-based, OpenAI-compatible mock LLM
(`scripts/mock-llm.ts`) and points the Worker at it. This exercises the whole stack offline.

### CLI

```bash
npm run cli -- "notification-service seems down. Investigate and open an incident if needed."
npm run cli -- --url https://agent-harness.arnozeng.com --max-steps 4 "Is auth-service healthy?"
```

The CLI prints the trace live and asks for approval (`y/N`) in the terminal. It exits with code 0 only
when the run completes. Environment variables: `AGENT_HARNESS_URL`, `AGENT_HARNESS_TOKEN`.

## Testing

```bash
npm test            # 67 Vitest tests (~1s), no network or API key needed
npm run typecheck   # worker, web, and node tsconfigs
```

| Area                  | Tests                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Successful execution  | Multi-tool run to a final answer; state, messages and trace asserted                                  |
| Tool failure          | Permanent error (no retry), transient error (retry then success), timeout (retries exhausted), invalid tool output |
| Malformed LLM output  | Invalid JSON arguments, schema violation, unknown tool, empty reply, malformed provider body, malformed budget |
| Approval              | Pause before `create_incident`, approve → executed once, reject → not executed and reported to the LLM, double-decision guard, cancel while paused |
| Execution limits      | Step limit, time budget, wrap-up partial answer (incl. failing wrap-up), identical-call loop guard, LLM timeout |
| API / persistence     | HTTP status codes, approval flow over HTTP, auth; full loop on real D1 via Miniflare, idempotency       |

## Deploy to Cloudflare

```bash
npx wrangler login
npx wrangler d1 create agent-harness       # put the database_id into wrangler.jsonc
npm run db:setup:remote                    # migrations + seed mock dataset
npx wrangler secret put LLM_API_KEY
npm run deploy                             # builds the UI and deploys the Worker
```

The custom domain is configured in `wrangler.jsonc` (`routes`). Remove that entry to deploy to
`*.workers.dev` instead.

## Configuration

| Name                      | Kind   | Default                            | Description                                       |
| ------------------------- | ------ | ---------------------------------- | ------------------------------------------------- |
| `LLM_API_KEY`             | secret | (required)                         | Key for the OpenAI-compatible endpoint            |
| `ACCESS_TOKEN`            | secret | unset (auth off)                   | If set, `/api/*` requires `Authorization: Bearer` |
| `LLM_BASE_URL`            | var    | `https://api.deepseek.com`         | Any OpenAI-compatible base URL                    |
| `LLM_MODEL`               | var    | `deepseek-flash`                   | Model name                                        |
| `LLM_EXTRA_BODY`          | var    | `{"thinking":{"type":"disabled"}}` | Extra provider-specific request fields (JSON)     |
| `LLM_TIMEOUT_MS`          | var    | `60000`                            | Timeout per LLM call                              |
| `LLM_MAX_RETRIES`         | var    | `2`                                | Retries for transient LLM errors                  |
| `TOOL_TIMEOUT_MS`         | var    | `3000`                             | Timeout per tool attempt                          |
| `TOOL_MAX_RETRIES`        | var    | `2`                                | Retries for transient tool errors                 |
| `MAX_STEPS`               | var    | `8`                                | Default max LLM steps per run (request may override, ≤ 20) |
| `MAX_RUN_DURATION_MS`     | var    | `180000`                           | Default active-time budget per run (≤ 10 min)     |
| `MAX_MALFORMED_RESPONSES` | var    | `3`                                | Malformed LLM outputs tolerated per run           |

Secrets go in `.dev.vars` (local) or `wrangler secret put` (production). Vars live in `wrangler.jsonc`.

## API

| Method & path                              | Description                                               |
| ------------------------------------------ | --------------------------------------------------------- |
| `POST /api/runs`                           | `{ objective, maxSteps?, maxDurationMs? }` → `202 { run }` |
| `GET /api/runs?limit&before`               | List runs (newest first, cursor pagination)               |
| `GET /api/runs/:id`                        | Run state + trace events + approvals                      |
| `GET /api/runs/:id/events?after=<seq>`     | Incremental trace                                         |
| `GET /api/runs/:id/messages`               | Raw LLM conversation (debugging)                          |
| `POST /api/runs/:id/approvals/:approvalId` | `{ decision: "approve" \| "reject", comment? }`           |
| `POST /api/runs/:id/cancel`                | Cancel a running or paused run                            |
| `POST /api/runs/:id/resume`                | Re-schedule a `running` run (recovery)                    |
| `GET /api/tools`                           | Tool metadata and JSON Schemas                            |
| `GET /api/services` · `/api/kb` · `/api/incidents` | Mock systems                                      |
| `GET /api/health` · `/api/config`          | Health and effective limits                               |

Errors are returned as `{ "error": { "code", "message", "details?", "requestId" } }`.

## Mock dataset

A public download is available here: [data.zip on OneDrive](https://1drv.ms/u/c/df68911c068015b1/IQBX3D-FpqWeS5waY5C070bnAWXFBdFbqRgGonJ_bBg6Is8?e=JoLyzP). It contains `data/services.json` and `data/kb_documents.json`, identical to the files in this repository.

[`data/services.json`](data/services.json) contains 9 services. Some have injected faults:
`payments-api` is flaky and `legacy-billing` times out. [`data/kb_documents.json`](data/kb_documents.json)
contains 12 runbooks and policies. `npm run seed:sql` turns them into `seed/seed.sql`. Incidents are
created at runtime.

## Project structure

```
src/worker/harness/   agent loop (state machine), retry/timeout, errors, store interface, prompt, logger
src/worker/llm/       LLM provider interface, OpenAI-compatible adapter, scripted test LLM
src/worker/tools/     tool registry + the three tools (Zod schemas)
src/worker/data/      D1 and in-memory implementations of RunStore / OpsData
src/worker/           Hono API (app.ts), Durable Object executor, service wiring
src/web/              React UI
src/shared/           types shared by worker, UI and CLI
cli/                  CLI client
migrations/ data/     D1 schema and mock dataset
tests/                Vitest suites
docs/                 PRD, design report, TSD, ADRs, draw.io diagrams, Postman collection
```

## License

Licensed under the [Apache License 2.0](LICENSE).
