import { z } from 'zod';
import { LLMRequestError, MalformedLLMResponseError } from '../harness/errors';
import type { ChatMessage, LLMProvider, LLMRequest, LLMResponse } from './types';

const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          reasoning_content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .nullish(),
        }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
});

export interface OpenAICompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Provider-specific request fields merged into the body, e.g. {"thinking":{"type":"disabled"}} for DeepSeek. */
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}

/** Works with any OpenAI-compatible chat completions API (DeepSeek, OpenAI, Workers AI, AI Gateway...). */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly model: string;

  constructor(private readonly config: OpenAICompatibleConfig) {
    this.model = config.model;
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    const doFetch = this.config.fetch ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.config.apiKey}` },
        body: JSON.stringify({
          ...this.config.extraBody,
          model: this.model,
          messages: request.messages.map(toWireMessage),
          tools: request.tools.map((t) => ({ type: 'function', function: t })),
          tool_choice: request.toolChoice ?? 'auto',
          temperature: 0.2,
        }),
        signal: request.signal,
      });
    } catch (err) {
      if (request.signal.aborted) throw request.signal.reason;
      throw new LLMRequestError(`LLM request failed: ${(err as Error).message}`, null, true);
    }

    const text = await res.text();
    if (!res.ok) {
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      throw new LLMRequestError(`LLM API returned HTTP ${res.status}`, res.status, retryable, { body: text.slice(0, 500) });
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new MalformedLLMResponseError('LLM API returned a non-JSON body', { body: text.slice(0, 500) });
    }
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success) {
      throw new MalformedLLMResponseError('LLM API response does not match the chat-completions schema', {
        issues: z.flattenError(parsed.error),
      });
    }

    const choice = parsed.data.choices[0]!;
    return {
      content: choice.message.content ?? null,
      reasoningContent: choice.message.reasoning_content ?? null,
      toolCalls: (choice.message.tool_calls ?? []).map((tc) => ({ id: tc.id, name: tc.function.name, arguments: tc.function.arguments })),
      finishReason: choice.finish_reason ?? null,
      usage: {
        promptTokens: parsed.data.usage?.prompt_tokens ?? 0,
        completionTokens: parsed.data.usage?.completion_tokens ?? 0,
      },
    };
  }
}

function toWireMessage(m: ChatMessage): Record<string, unknown> {
  switch (m.role) {
    case 'assistant': {
      const wire: Record<string, unknown> = { role: 'assistant', content: m.content ?? '' };
      if (m.toolCalls?.length) {
        wire.tool_calls = m.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: tc.arguments } }));
      }
      // Reasoning models (e.g. DeepSeek thinking mode) require reasoning to be echoed back during tool loops.
      if (m.reasoningContent) wire.reasoning_content = m.reasoningContent;
      return wire;
    }
    case 'tool':
      return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
    default:
      return { role: m.role, content: m.content };
  }
}
