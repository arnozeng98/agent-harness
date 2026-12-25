import type { LLMProvider, LLMRequest, LLMResponse, ToolCall } from './types';

/**
 * A step in a scripted conversation: either a canned response, an error to throw, or a function
 * that inspects the request (e.g. to assert on tool results) and returns a response.
 */
export type ScriptStep =
  | { reply: string }
  | { toolCalls: Array<Omit<ToolCall, 'id'> & { id?: string }>; content?: string }
  | { throw: Error }
  | { hang: true }
  | ((request: LLMRequest) => LLMResponse | Promise<LLMResponse>);

/** Deterministic LLM used by tests to reproduce success and failure paths without network access. */
export class ScriptedLLM implements LLMProvider {
  readonly model = 'scripted-test-model';
  readonly requests: LLMRequest[] = [];
  private index = 0;

  constructor(private readonly script: ScriptStep[]) {}

  get remaining(): number {
    return this.script.length - this.index;
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const step = this.script[this.index++];
    if (!step) throw new Error(`ScriptedLLM: script exhausted after ${this.index - 1} calls`);
    if (typeof step === 'function') return step(request);
    if ('throw' in step) throw step.throw;
    if ('hang' in step) {
      return new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)));
    }
    const usage = { promptTokens: 10, completionTokens: 5 };
    if ('reply' in step) return { content: step.reply, toolCalls: [], reasoningContent: null, finishReason: 'stop', usage };
    return {
      content: step.content ?? null,
      toolCalls: step.toolCalls.map((tc, i) => ({ id: tc.id ?? `call_${this.index}_${i}`, name: tc.name, arguments: tc.arguments })),
      reasoningContent: null,
      finishReason: 'tool_calls',
      usage,
    };
  }
}
