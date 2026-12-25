# 6. Provider-agnostic OpenAI-compatible LLM adapter

- Status: Accepted
- Date: 2026-12-25

## Context

The harness needs reliable function calling from a real hosted model. These constraints apply:

- The deployment may be reached from regions where some providers refuse requests: Worker egress follows the visitor's nearest Cloudflare location.
- Cost should be low.
- The model choice should be swappable without code changes.
- DeepSeek's current models enable "thinking" mode by default. In that mode, `reasoning_content` must be echoed back during tool loops, and latency is higher.

## Decision

Define a minimal `LLMProvider` interface:

```
chat({messages, tools, signal}) → {content, toolCalls, reasoningContent, finishReason, usage}
```

Implement it once as `OpenAICompatibleProvider`, configured by `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`, and `LLM_EXTRA_BODY`.

The default is **DeepSeek `deepseek-flash`**, with `LLM_EXTRA_BODY = {"thinking":{"type":"disabled"}}` for latency.

The adapter:

- validates the response with Zod;
- classifies errors as retryable or non-retryable;
- echoes `reasoning_content` back whenever the model returns it, so thinking mode can be turned on by configuration alone.

## Consequences

- Switching to OpenAI, Workers AI (OpenAI-compatible endpoint), an AI Gateway URL, or any other compatible provider only needs configuration changes.
- Provider quirks are isolated in one file.
- Features that are not OpenAI-compatible (for example Anthropic-native tool use) would need a second adapter behind the same interface.

## Alternatives considered

- **Workers AI binding only.** No API key needed, but tool calling was less reliable on the available open models.
- **Vendor SDKs.** Heavier bundles and less control over timeouts and error classification inside Workers.
