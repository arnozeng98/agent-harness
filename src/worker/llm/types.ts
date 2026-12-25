// Provider-agnostic chat model contract (modelled on the OpenAI chat-completions format).

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string exactly as produced by the model; parsed and validated by the harness. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[]; reasoningContent?: string | null }
  | { role: 'tool'; toolCallId: string; content: string };

export interface LLMToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LLMRequest {
  messages: ChatMessage[];
  tools: LLMToolSpec[];
  /** "none" forbids tool calls for this request (tools stay declared so the history remains valid). Default "auto". */
  toolChoice?: 'auto' | 'none';
  signal: AbortSignal;
}

export interface LLMResponse {
  content: string | null;
  toolCalls: ToolCall[];
  reasoningContent: string | null;
  finishReason: string | null;
  usage: { promptTokens: number; completionTokens: number };
}

export interface LLMProvider {
  readonly model: string;
  chat(request: LLMRequest): Promise<LLMResponse>;
}
