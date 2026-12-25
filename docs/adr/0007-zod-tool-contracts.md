# 7. Zod schemas as the single source of truth for tool contracts

- Status: Accepted
- Date: 2026-12-25

## Context

Each tool needs four things that must stay in sync:

1. the JSON Schema sent to the LLM;
2. runtime validation of the LLM-supplied arguments;
3. validation of the tool's output;
4. TypeScript types for the implementation.

Maintaining these by hand invites drift.

## Decision

Declare each tool with `defineTool({ name, description, input, output, requiresApproval, timeoutMs?, maxRetries?, execute })`, where `input` and `output` are Zod schemas.

- `ToolRegistry.toLLMSpecs()` derives the LLM JSON Schema with `z.toJSONSchema(input, { io: "input" })`.
- The harness validates arguments with `input.safeParse`. Schemas are strict: unknown keys are rejected, strings trimmed, defaults applied.
- The harness validates results with `output.safeParse`. Failures become `TOOL_OUTPUT_INVALID`, which is not retried.
- `execute` receives the parsed input type.

## Consequences

- A schema change propagates everywhere at once, and type errors surface at compile time.
- Validation issues are structured (`path`, `message`), so they can be fed back to the LLM for self-correction ([ADR-0008](0008-recoverable-errors-to-llm.md)).
- Output validation protects the model from corrupted upstream data.
- The JSON Schema is limited to what Zod can express in JSON Schema; this has been sufficient for the current tools.

## Alternatives considered

- **Hand-written JSON Schema + Ajv.** Needs separate TypeScript types, and they drift.
- **TypeScript types only.** No runtime validation, which is unacceptable for untrusted LLM output.
