import { z } from 'zod';
import { D1OpsData } from './data/d1-ops-data';
import { D1RunStore } from './data/d1-run-store';
import type { OpsData } from './data/ops-data';
import { AgentHarness, DEFAULT_HARNESS_CONFIG, type HarnessConfig } from './harness/harness';
import { createConsoleLogger, type Logger } from './harness/logger';
import { realSleep } from './harness/retry';
import type { RunStore } from './harness/store';
import { OpenAICompatibleProvider } from './llm/openai';
import { createToolRegistry } from './tools';
import type { ToolRegistry } from './tools/registry';

/** Bindings + vars from wrangler.jsonc, plus secrets that are not declared there. */
export interface AppEnv extends Env {
  LLM_API_KEY?: string;
  ACCESS_TOKEN?: string;
}

const int = (fallback: number) => z.coerce.number().int().positive().catch(fallback);

const jsonObject = z
  .string()
  .transform((s, ctx) => {
    try {
      const v = JSON.parse(s);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // fall through
    }
    ctx.addIssue({ code: 'custom', message: 'must be a JSON object' });
    return z.NEVER;
  })
  .catch({});

const envSchema = z.object({
  LLM_BASE_URL: z.string().url().catch('https://api.deepseek.com'),
  LLM_MODEL: z.string().min(1).catch('deepseek-flash'),
  LLM_EXTRA_BODY: jsonObject,
  LLM_TIMEOUT_MS: int(DEFAULT_HARNESS_CONFIG.llmTimeoutMs),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(5).catch(DEFAULT_HARNESS_CONFIG.llmMaxRetries),
  TOOL_TIMEOUT_MS: int(DEFAULT_HARNESS_CONFIG.toolTimeoutMs),
  TOOL_MAX_RETRIES: z.coerce.number().int().min(0).max(5).catch(DEFAULT_HARNESS_CONFIG.toolMaxRetries),
  MAX_STEPS: int(DEFAULT_HARNESS_CONFIG.defaultMaxSteps),
  MAX_RUN_DURATION_MS: int(DEFAULT_HARNESS_CONFIG.defaultMaxDurationMs),
  MAX_MALFORMED_RESPONSES: int(DEFAULT_HARNESS_CONFIG.maxMalformedResponses),
});

export interface AppConfig {
  llmBaseUrl: string;
  llmModel: string;
  llmExtraBody: Record<string, unknown>;
  llmConfigured: boolean;
  harness: HarnessConfig;
  /** Upper bounds for per-run overrides accepted by the API. */
  limits: { maxSteps: number; maxDurationMs: number };
}

export function loadConfig(env: Partial<Record<keyof AppEnv, unknown>>): AppConfig {
  const v = envSchema.parse(env);
  return {
    llmBaseUrl: v.LLM_BASE_URL,
    llmModel: v.LLM_MODEL,
    llmExtraBody: v.LLM_EXTRA_BODY,
    llmConfigured: typeof env.LLM_API_KEY === 'string' && env.LLM_API_KEY.length > 0,
    harness: {
      ...DEFAULT_HARNESS_CONFIG,
      llmTimeoutMs: v.LLM_TIMEOUT_MS,
      llmMaxRetries: v.LLM_MAX_RETRIES,
      toolTimeoutMs: v.TOOL_TIMEOUT_MS,
      toolMaxRetries: v.TOOL_MAX_RETRIES,
      defaultMaxSteps: v.MAX_STEPS,
      defaultMaxDurationMs: v.MAX_RUN_DURATION_MS,
      maxMalformedResponses: v.MAX_MALFORMED_RESPONSES,
    },
    limits: { maxSteps: 20, maxDurationMs: 600_000 },
  };
}

/** Everything a request handler needs; swapped for in-memory fakes in tests. */
export interface Services {
  config: AppConfig;
  store: RunStore;
  data: OpsData;
  tools: ToolRegistry;
  harness: AgentHarness;
  /** Schedules background execution of a run (a Durable Object alarm in production). */
  executor: { schedule(runId: string): Promise<void> };
  logger: Logger;
}

export function createServices(env: AppEnv, logger: Logger = createConsoleLogger({ service: 'agent-harness' })): Services {
  const config = loadConfig(env);
  const store = new D1RunStore(env.DB);
  const data = new D1OpsData(env.DB);
  const tools = createToolRegistry();
  const llm = new OpenAICompatibleProvider({
    baseUrl: config.llmBaseUrl,
    apiKey: env.LLM_API_KEY ?? '',
    model: config.llmModel,
    extraBody: config.llmExtraBody,
  });
  const harness = new AgentHarness({ store, data, tools, llm, config: config.harness, logger, sleep: realSleep });
  return {
    config,
    store,
    data,
    tools,
    harness,
    logger,
    executor: {
      async schedule(runId) {
        await env.RUN_EXECUTOR.get(env.RUN_EXECUTOR.idFromName(runId)).schedule(runId);
      },
    },
  };
}
