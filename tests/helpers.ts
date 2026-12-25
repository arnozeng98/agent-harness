import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KbDocument, Service } from '../src/shared/types';
import { MemoryOpsData } from '../src/worker/data/memory-ops-data';
import { MemoryRunStore } from '../src/worker/data/memory-run-store';
import { AgentHarness, DEFAULT_HARNESS_CONFIG, type HarnessConfig } from '../src/worker/harness/harness';
import { silentLogger } from '../src/worker/harness/logger';
import { ScriptedLLM, type ScriptStep } from '../src/worker/llm/scripted';
import { createToolRegistry } from '../src/worker/tools';
import type { ToolRegistry } from '../src/worker/tools/registry';

const root = join(import.meta.dirname, '..');

export function loadDataset(): { services: Service[]; docs: KbDocument[] } {
  const rawServices = JSON.parse(readFileSync(join(root, 'data/services.json'), 'utf8')) as Array<Record<string, any>>;
  const rawDocs = JSON.parse(readFileSync(join(root, 'data/kb_documents.json'), 'utf8')) as Array<Record<string, any>>;
  return {
    services: rawServices.map((s) => ({
      name: s.name,
      displayName: s.display_name,
      status: s.status,
      description: s.description,
      ownerTeam: s.owner_team,
      region: s.region,
      latencyP95Ms: s.latency_p95_ms,
      errorRate: s.error_rate,
      uptime30d: s.uptime_30d,
      dependencies: s.dependencies,
      statusMessage: s.status_message,
      simulate: s.simulate,
      updatedAt: s.updated_at,
    })),
    docs: rawDocs.map((d) => ({ id: d.id, title: d.title, category: d.category, tags: d.tags, content: d.content, updatedAt: d.updated_at })),
  };
}

export const TEST_CONFIG: HarnessConfig = {
  ...DEFAULT_HARNESS_CONFIG,
  llmTimeoutMs: 200,
  toolTimeoutMs: 50,
  llmRetryBaseDelayMs: 1,
  toolRetryBaseDelayMs: 1,
};

export interface Fixture {
  harness: AgentHarness;
  store: MemoryRunStore;
  data: MemoryOpsData;
  llm: ScriptedLLM;
  sleeps: number[];
}

export function createFixture(
  script: ScriptStep[],
  opts: { config?: Partial<HarnessConfig>; tools?: ToolRegistry; now?: () => number } = {},
): Fixture {
  const { services, docs } = loadDataset();
  const store = new MemoryRunStore();
  const data = new MemoryOpsData(services, docs);
  const llm = new ScriptedLLM(script);
  const sleeps: number[] = [];
  const harness = new AgentHarness({
    store,
    data,
    llm,
    tools: opts.tools ?? createToolRegistry(),
    config: { ...TEST_CONFIG, ...opts.config },
    logger: silentLogger,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: opts.now,
  });
  return { harness, store, data, llm, sleeps };
}

/** Parses the JSON payload of tool-result messages in an LLM request. */
export function toolResults(llm: ScriptedLLM, requestIndex: number): Array<{ ok: boolean; result?: any; error?: any }> {
  return llm.requests[requestIndex]!.messages.flatMap((m) => (m.role === 'tool' ? [JSON.parse(m.content)] : []));
}

export const call = (name: string, args: unknown) => ({ name, arguments: typeof args === 'string' ? args : JSON.stringify(args) });
