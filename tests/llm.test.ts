import { describe, expect, it } from 'vitest';
import { LLMRequestError, MalformedLLMResponseError } from '../src/worker/harness/errors';
import { OpenAICompatibleProvider } from '../src/worker/llm/openai';
import type { LLMRequest } from '../src/worker/llm/types';

function provider(respond: (body: any) => Response | Promise<Response>) {
  const bodies: any[] = [];
  const p = new OpenAICompatibleProvider({
    baseUrl: 'https://llm.example/v1/',
    apiKey: 'test-key',
    model: 'test-model',
    fetch: (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://llm.example/v1/chat/completions');
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
      const body = JSON.parse(init.body as string);
      bodies.push(body);
      return respond(body);
    }) as typeof fetch,
  });
  return { p, bodies };
}

const request: LLMRequest = {
  messages: [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: null, toolCalls: [{ id: 'c1', name: 'get_service_status', arguments: '{}' }], reasoningContent: 'thinking' },
    { role: 'tool', toolCallId: 'c1', content: '{"ok":true}' },
  ],
  tools: [{ name: 'get_service_status', description: 'd', parameters: { type: 'object' } }],
  signal: new AbortController().signal,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('OpenAICompatibleProvider', () => {
  it('maps the request to the wire format and parses tool calls', async () => {
    const { p, bodies } = provider(() =>
      json({
        choices: [
          {
            message: { content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'search_knowledge_base', arguments: '{"query":"x"}' } }] },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      }),
    );
    const res = await p.chat(request);
    expect(res).toMatchObject({
      content: null,
      toolCalls: [{ id: 't1', name: 'search_knowledge_base', arguments: '{"query":"x"}' }],
      usage: { promptTokens: 12, completionTokens: 3 },
    });
    const sent = bodies[0];
    expect(sent.model).toBe('test-model');
    expect(sent.tools[0]).toEqual({ type: 'function', function: request.tools[0] });
    expect(sent.messages[2]).toMatchObject({ role: 'assistant', reasoning_content: 'thinking', tool_calls: [{ id: 'c1', type: 'function' }] });
    expect(sent.messages[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' });
  });

  it('merges provider-specific extra body fields', async () => {
    const bodies: any[] = [];
    const p = new OpenAICompatibleProvider({
      baseUrl: 'https://llm.example/v1',
      apiKey: 'k',
      model: 'm',
      extraBody: { thinking: { type: 'disabled' }, model: 'ignored' },
      fetch: (async (_: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return json({ choices: [{ message: { content: 'hi' } }] });
      }) as typeof fetch,
    });
    await p.chat(request);
    expect(bodies[0]).toMatchObject({ thinking: { type: 'disabled' }, model: 'm' });
  });

  it.each([
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
  ])('classifies HTTP %i (retryable=%s)', async (status, retryable) => {
    const { p } = provider(() => json({ error: 'nope' }, status));
    const err = await p.chat(request).catch((e) => e);
    expect(err).toBeInstanceOf(LLMRequestError);
    expect(err).toMatchObject({ code: `LLM_HTTP_${status}`, retryable });
  });

  it('treats network failures as retryable', async () => {
    const { p } = provider(() => {
      throw new TypeError('fetch failed');
    });
    await expect(p.chat(request)).rejects.toMatchObject({ code: 'LLM_NETWORK_ERROR', retryable: true });
  });

  it.each([
    ['non-JSON body', () => new Response('<html>Bad gateway</html>')],
    ['missing choices', () => json({ id: 'x' })],
    ['empty choices', () => json({ choices: [] })],
    ['tool call without arguments', () => json({ choices: [{ message: { tool_calls: [{ id: 'a', function: { name: 'x' } }] } }] })],
  ])('raises MalformedLLMResponseError for %s', async (_, respond) => {
    const { p } = provider(respond);
    await expect(p.chat(request)).rejects.toBeInstanceOf(MalformedLLMResponseError);
  });
});
