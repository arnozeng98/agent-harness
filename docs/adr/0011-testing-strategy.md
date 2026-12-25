# 11. Deterministic testing with a scripted LLM and real D1

- Status: Accepted
- Date: 2026-12-25

## Context

The important behaviours are failure paths: malformed model output, tool timeouts, retries, approval races, limits. A real LLM cannot produce these on demand, and its responses are nondeterministic and cost money. SQL behaviour (conditional updates, `UNIQUE` constraints, atomic `seq`) must be tested against real SQLite semantics, not just mocks.

## Decision

- **`ScriptedLLM`** replays a script of responses, thrown errors, hangs, or functions that assert on the request (for example, that tool results were sent back).
- **In-memory stores** (`MemoryRunStore`, `MemoryOpsData`) are loaded from the same `data/*.json` dataset as production. They are used for fast harness and API tests.
- **Injected `sleep` and `now`**: backoff completes instantly, and time limits are tested with a fake clock.
- **Real D1 through Miniflare** (workerd) in plain Vitest runs migrations, the seed, idempotency checks, conditional updates, and the full approval loop.
- **HTTP tests** call `app.request()`, with the executor replaced by an inline `runUntilIdle()`.
- **Manual end-to-end:** `npm run dev:mock` runs the real Worker, Durable Object and local D1 against a rule-based, OpenAI-compatible mock LLM. Production smoke tests use DeepSeek.

## Consequences

- 64 tests run in about 1 s with no network or API key, and they run in CI on every push.
- The same dataset feeds tests and production, so behaviour stays consistent.
- The Durable Object alarm path is covered by manual end-to-end checks, not by automated tests.

## Alternatives considered

- **`@cloudflare/vitest-pool-workers` for everything.** More realistic, but slower and more coupled to Vitest and pool versions. Plain Vitest plus Miniflare covers the SQL risk.
- **Recorded real LLM responses (VCR).** Realistic, but brittle when prompts change, and it cannot easily produce rare failure modes.
