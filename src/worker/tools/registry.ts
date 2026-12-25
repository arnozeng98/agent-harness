import { z } from 'zod';
import type { ToolInfo } from '../../shared/types';
import type { OpsData } from '../data/ops-data';
import type { Sleep } from '../harness/retry';
import type { LLMToolSpec } from '../llm/types';

export interface ToolContext {
  runId: string;
  toolCallId: string;
  /** 1-based attempt number (tools can use it for idempotency or fault simulation). */
  attempt: number;
  signal: AbortSignal;
  data: OpsData;
  sleep: Sleep;
}

export interface ToolDefinition<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  input: I;
  output: O;
  /** If true the harness pauses the run until a human approves the exact call. */
  requiresApproval: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  execute(input: z.output<I>, ctx: ToolContext): Promise<z.input<O>>;
}

export function defineTool<I extends z.ZodType, O extends z.ZodType>(def: ToolDefinition<I, O>): ToolDefinition<I, O> {
  return def;
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  constructor(tools: ToolDefinition[]) {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) throw new Error(`Duplicate tool ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  toLLMSpecs(): LLMToolSpec[] {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description + (t.requiresApproval ? ' Requires human approval; the run pauses until a user approves or rejects.' : ''),
      parameters: jsonSchema(t.input),
    }));
  }

  describe(defaults: { timeoutMs: number; maxRetries: number }): ToolInfo[] {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description,
      requiresApproval: t.requiresApproval,
      timeoutMs: t.timeoutMs ?? defaults.timeoutMs,
      maxRetries: t.maxRetries ?? defaults.maxRetries,
      inputSchema: jsonSchema(t.input),
    }));
  }
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  return rest;
}
