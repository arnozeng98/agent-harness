import type { Approval, Run, RunEvent, RunStatus } from '../../shared/types';
import type { OpsData } from '../data/ops-data';
import type { ChatMessage, LLMProvider, LLMResponse, ToolCall } from '../llm/types';
import type { ToolRegistry } from '../tools/registry';
import { ConflictError, HarnessError, MalformedLLMResponseError, NotFoundError, toHarnessError, ValidationError } from './errors';
import type { Logger } from './logger';
import { buildSystemPrompt } from './prompt';
import { withRetry, withTimeout, type Sleep } from './retry';
import type { NewEvent, RunStore } from './store';

/** Per-step metrics persisted atomically with status transitions. */
type Progress = { stepCount: number; malformedCount: number; promptTokens: number; completionTokens: number; activeMs: number };

export interface HarnessConfig {
  llmTimeoutMs: number;
  llmMaxRetries: number;
  llmRetryBaseDelayMs: number;
  toolTimeoutMs: number;
  toolMaxRetries: number;
  toolRetryBaseDelayMs: number;
  /** Malformed LLM outputs tolerated per run (bad JSON, unknown tools, invalid args, empty replies). */
  maxMalformedResponses: number;
  /** Identical tool calls (same name + args) allowed per run before the loop guard blocks them. */
  maxIdenticalToolCalls: number;
  maxToolResultChars: number;
  defaultMaxSteps: number;
  defaultMaxDurationMs: number;
  /** On a step/time limit, make one tool-less LLM call to produce a best-effort partial answer. */
  wrapUpOnLimit: boolean;
  wrapUpTimeoutMs: number;
}

export const DEFAULT_HARNESS_CONFIG: HarnessConfig = {
  llmTimeoutMs: 60_000,
  llmMaxRetries: 2,
  llmRetryBaseDelayMs: 1_000,
  toolTimeoutMs: 3_000,
  toolMaxRetries: 2,
  toolRetryBaseDelayMs: 300,
  maxMalformedResponses: 3,
  maxIdenticalToolCalls: 2,
  maxToolResultChars: 8_000,
  defaultMaxSteps: 8,
  defaultMaxDurationMs: 180_000,
  wrapUpOnLimit: true,
  wrapUpTimeoutMs: 30_000,
};

export interface HarnessDeps {
  store: RunStore;
  llm: LLMProvider;
  tools: ToolRegistry;
  data: OpsData;
  config: HarnessConfig;
  logger: Logger;
  sleep: Sleep;
  /** Injectable clock (ms) so time limits are testable. */
  now?: () => number;
}

/**
 * - continue: more work is ready, schedule another step immediately.
 * - paused:   waiting for a human (approval); an external event resumes the run.
 * - finished: the run reached a terminal status.
 */
export type StepOutcome = 'continue' | 'paused' | 'finished';

export interface StartRunInput {
  objective: string;
  maxSteps?: number;
  maxDurationMs?: number;
}

type ToolResultPayload = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string; details?: unknown } };

/**
 * The agent loop as a persisted state machine. Each `step()` loads state from the store, does one
 * unit of work (either one LLM call, or executing the tool calls the LLM requested), persists the
 * result and reports what should happen next. Because nothing lives in memory between steps, a run
 * survives restarts and can pause indefinitely for human approval.
 */
export class AgentHarness {
  private readonly now: () => number;

  constructor(private readonly deps: HarnessDeps) {
    this.now = deps.now ?? Date.now;
  }

  async startRun(input: StartRunInput): Promise<Run> {
    const { store, config, llm, tools } = this.deps;
    const maxSteps = input.maxSteps ?? config.defaultMaxSteps;
    const run = await store.createRun(
      {
        id: crypto.randomUUID(),
        objective: input.objective,
        model: llm.model,
        maxSteps,
        maxDurationMs: input.maxDurationMs ?? config.defaultMaxDurationMs,
      },
      [
        { role: 'system', content: buildSystemPrompt(new Date(this.now()), tools.names(), maxSteps) },
        { role: 'user', content: input.objective },
      ],
    );
    await this.emit(run.id, {
      type: 'run_started',
      level: 'info',
      summary: `Run started (model ${run.model}, max ${plural(run.maxSteps, 'LLM step')}, ${Math.round(run.maxDurationMs / 1000)} s budget)`,
      data: { objective: run.objective, maxSteps: run.maxSteps, maxDurationMs: run.maxDurationMs, tools: tools.names() },
    });
    return run;
  }

  async step(runId: string): Promise<StepOutcome> {
    const startedAt = this.now();
    const run = await this.deps.store.getRun(runId);
    if (!run) throw new NotFoundError(`Run ${runId} not found`);
    if (run.status === 'awaiting_approval') return 'paused';
    if (run.status !== 'running') return 'finished';

    const counters = { stepCount: run.stepCount, malformedCount: run.malformedCount, promptTokens: run.promptTokens, completionTokens: run.completionTokens };
    // Counters are written together with any status transition so readers never see a terminal/paused run with stale metrics.
    const progress = (): Progress => ({ ...counters, activeMs: run.activeMs + (this.now() - startedAt) });
    try {
      const messages = await this.deps.store.getMessages(runId);

      if (run.activeMs >= run.maxDurationMs) {
        return await this.limitReached(run, messages, counters, progress, {
          errorCode: 'MAX_DURATION_EXCEEDED',
          errorMessage: `Run exceeded its time budget of ${run.maxDurationMs}ms (active ${run.activeMs}ms)`,
        });
      }

      const pending = pendingToolCalls(messages);
      if (pending.length > 0) {
        const outcome = await this.executeToolCalls(run, messages, pending, counters, progress);
        if (outcome !== 'continue') return outcome;
        if (counters.malformedCount > this.deps.config.maxMalformedResponses) return await this.failMalformed(run, progress());
        return 'continue';
      }

      if (run.stepCount >= run.maxSteps) {
        return await this.limitReached(run, messages, counters, progress, {
          errorCode: 'MAX_STEPS_EXCEEDED',
          errorMessage: `Run used all ${plural(run.maxSteps, 'LLM step')} allowed before the agent finished`,
        });
      }

      let response: LLMResponse;
      try {
        response = await this.callLLM(run, messages, counters);
      } catch (err) {
        const e = toHarnessError(err);
        return await this.finish(run, 'failed', { ...progress(), errorCode: e.code === 'TIMEOUT' ? 'LLM_TIMEOUT' : e.code, errorMessage: e.message });
      }
      counters.stepCount++;
      counters.promptTokens += response.usage.promptTokens;
      counters.completionTokens += response.usage.completionTokens;

      if (response.toolCalls.length > 0) {
        await this.deps.store.appendMessages(runId, [
          { role: 'assistant', content: response.content, toolCalls: response.toolCalls, reasoningContent: response.reasoningContent },
        ]);
        return 'continue';
      }

      const answer = response.content?.trim();
      if (answer) {
        await this.deps.store.appendMessages(runId, [{ role: 'assistant', content: answer, reasoningContent: response.reasoningContent }]);
        return await this.finish(run, 'completed', { ...progress(), finalAnswer: answer });
      }

      counters.malformedCount++;
      await this.emit(runId, {
        type: 'llm_malformed',
        level: 'warn',
        summary: 'LLM returned neither content nor tool calls; asking it to try again',
        data: { finishReason: response.finishReason },
      });
      if (counters.malformedCount > this.deps.config.maxMalformedResponses) return await this.failMalformed(run, progress());
      await this.deps.store.appendMessages(runId, [
        { role: 'user', content: 'Your previous response was empty. Either call a tool or reply with the final answer.' },
      ]);
      return 'continue';
    } finally {
      await this.deps.store.updateRun(runId, { ...counters, activeMs: run.activeMs + (this.now() - startedAt) });
    }
  }

  /** Drives a run until it pauses or finishes. Used by tests and the in-process executor. */
  async runUntilIdle(runId: string, maxIterations = 100): Promise<StepOutcome> {
    for (let i = 0; i < maxIterations; i++) {
      const outcome = await this.step(runId);
      if (outcome !== 'continue') return outcome;
    }
    throw new Error(`runUntilIdle: exceeded ${maxIterations} iterations`);
  }

  async decideApproval(runId: string, approvalId: string, decision: 'approve' | 'reject', comment: string | null): Promise<Approval> {
    const { store } = this.deps;
    const run = await store.getRun(runId);
    if (!run) throw new NotFoundError(`Run ${runId} not found`);
    const approval = await store.getApproval(approvalId);
    if (!approval || approval.runId !== runId) throw new NotFoundError(`Approval ${approvalId} not found for run ${runId}`);
    if (approval.status !== 'pending') throw new ConflictError(`Approval was already ${approval.status}`);
    if (run.status !== 'awaiting_approval') throw new ConflictError(`Run is ${run.status}, not awaiting approval`);

    const status = decision === 'approve' ? 'approved' : 'rejected';
    if (!(await store.decideApproval(approvalId, status, comment))) throw new ConflictError('Approval was decided concurrently');
    await this.emit(runId, {
      type: 'approval_decided',
      level: decision === 'approve' ? 'info' : 'warn',
      summary: `User ${status} ${approval.toolName}${comment ? `: ${comment}` : ''}`,
      data: { approvalId, toolName: approval.toolName, decision: status, comment },
    });
    await store.updateRun(runId, { status: 'running' }, ['awaiting_approval']);
    return (await store.getApproval(approvalId))!;
  }

  async cancel(runId: string, reason = 'Cancelled by user'): Promise<Run> {
    const { store } = this.deps;
    const run = await store.getRun(runId);
    if (!run) throw new NotFoundError(`Run ${runId} not found`);
    const ok = await store.updateRun(
      runId,
      { status: 'cancelled', errorCode: 'CANCELLED', errorMessage: reason, completedAt: new Date(this.now()).toISOString() },
      ['running', 'awaiting_approval'],
    );
    if (!ok) throw new ConflictError(`Run is already ${run.status}`);
    await this.emit(runId, { type: 'run_cancelled', level: 'warn', summary: reason });
    return (await store.getRun(runId))!;
  }

  /** Marks a run failed after an unexpected infrastructure error (e.g. the executor gave up retrying). */
  async failRun(runId: string, code: string, message: string): Promise<void> {
    const run = await this.deps.store.getRun(runId);
    if (run && (run.status === 'running' || run.status === 'awaiting_approval')) {
      await this.finish(run, 'failed', { errorCode: code, errorMessage: message }, ['running', 'awaiting_approval']);
    }
  }

  // ---------------------------------------------------------------------------------------------

  private async callLLM(run: Run, messages: ChatMessage[], counters: { malformedCount: number }): Promise<LLMResponse> {
    const { llm, tools, config, sleep } = this.deps;
    const specs = tools.toLLMSpecs();
    const { value } = await withRetry(
      async (attempt) => {
        const t0 = this.now();
        const raw = await withTimeout('LLM call', config.llmTimeoutMs, (signal) => llm.chat({ messages, tools: specs, signal }));
        // Re-key tool calls: provider ids are not guaranteed unique across turns, and approvals are bound to the id.
        const response: LLMResponse = {
          ...raw,
          toolCalls: raw.toolCalls.map((tc, i) => ({ ...tc, id: `call_${run.stepCount + 1}_${i}_${crypto.randomUUID().slice(0, 8)}` })),
        };
        await this.emit(run.id, {
          type: 'llm_call',
          level: 'info',
          summary: response.toolCalls.length
            ? `LLM requested ${response.toolCalls.map((t) => t.name).join(', ')}`
            : 'LLM produced a final answer',
          durationMs: this.now() - t0,
          data: {
            step: run.stepCount + 1,
            attempt,
            model: llm.model,
            inputMessages: messages.length,
            content: response.content,
            toolCalls: response.toolCalls,
            finishReason: response.finishReason,
            usage: response.usage,
          },
        });
        return response;
      },
      {
        maxRetries: config.llmMaxRetries,
        baseDelayMs: config.llmRetryBaseDelayMs,
        sleep,
        onAttemptFailed: async ({ attempt, error, willRetry, delayMs }) => {
          const malformed = error instanceof MalformedLLMResponseError;
          if (malformed) counters.malformedCount++;
          await this.emit(run.id, {
            type: malformed ? 'llm_malformed' : 'llm_error',
            level: willRetry ? 'warn' : 'error',
            summary: `LLM attempt ${attempt} failed: ${error.message}${willRetry ? ` (retrying in ${delayMs}ms)` : ''}`,
            data: { attempt, code: error.code, details: error.details, willRetry },
          });
        },
      },
    );
    return value;
  }

  private async executeToolCalls(
    run: Run,
    messages: ChatMessage[],
    pending: ToolCall[],
    counters: { malformedCount: number },
    progress: () => Progress,
  ): Promise<StepOutcome> {
    const { store, tools, config } = this.deps;

    for (const call of pending) {
      const current = await store.getRun(run.id);
      if (current?.status !== 'running') return current?.status === 'awaiting_approval' ? 'paused' : 'finished';

      const respond = async (payload: ToolResultPayload) => {
        await store.appendMessages(run.id, [{ role: 'tool', toolCallId: call.id, content: truncate(JSON.stringify(payload), config.maxToolResultChars) }]);
      };
      const reject = async (code: string, message: string, details?: unknown, malformed = true) => {
        if (malformed) counters.malformedCount++;
        await this.emit(run.id, {
          type: malformed ? 'validation_error' : 'guard_triggered',
          level: 'warn',
          summary: `${call.name}: ${message}`,
          data: { toolCallId: call.id, tool: call.name, arguments: call.arguments, code, details },
        });
        await respond({ ok: false, error: { code, message, details } });
      };

      const tool = tools.get(call.name);
      if (!tool) {
        await reject('UNKNOWN_TOOL', `Tool "${call.name}" does not exist. Available tools: ${tools.names().join(', ')}`);
        continue;
      }

      let rawArgs: unknown;
      try {
        rawArgs = JSON.parse(call.arguments.trim() || '{}');
      } catch {
        await reject('INVALID_JSON', 'Tool arguments are not valid JSON', { arguments: call.arguments.slice(0, 500) });
        continue;
      }
      const parsedInput = tool.input.safeParse(rawArgs);
      if (!parsedInput.success) {
        await reject('INVALID_ARGUMENTS', 'Tool arguments failed schema validation', { issues: formatIssues(parsedInput.error.issues) });
        continue;
      }
      const input = parsedInput.data;

      const history = allToolCalls(messages);
      const currentIndex = history.findIndex((h) => h.id === call.id);
      const previous = history.slice(0, currentIndex).filter((h) => h.fingerprint === history[currentIndex]?.fingerprint).length;
      if (previous >= config.maxIdenticalToolCalls) {
        await reject(
          'REPEATED_TOOL_CALL',
          `Identical ${call.name} call already made ${previous} times in this run. Use the earlier result or give a final answer.`,
          undefined,
          false,
        );
        continue;
      }

      if (tool.requiresApproval) {
        const approval = await store.findApproval(run.id, call.id);
        if (!approval || approval.status === 'pending') {
          const created = approval ?? (await store.createApproval({ runId: run.id, toolCallId: call.id, toolName: call.name, args: input }));
          if (!approval) {
            await this.emit(run.id, {
              type: 'approval_requested',
              level: 'warn',
              summary: `Waiting for human approval to call ${call.name}`,
              data: { approvalId: created.id, toolCallId: call.id, tool: call.name, args: input },
            });
          }
          const paused = await store.updateRun(run.id, { ...progress(), status: 'awaiting_approval' }, ['running']);
          return paused ? 'paused' : 'finished';
        }
        if (approval.status === 'rejected') {
          await respond({
            ok: false,
            error: {
              code: 'APPROVAL_REJECTED',
              message: `A human operator rejected this ${call.name} call. Do not retry it.${approval.comment ? ` Reason: ${approval.comment}` : ''}`,
            },
          });
          continue;
        }
      }

      await respond(await this.invokeTool(run, call, input));
    }
    return 'continue';
  }

  private async invokeTool(run: Run, call: ToolCall, input: unknown): Promise<ToolResultPayload> {
    const { tools, config, data, sleep } = this.deps;
    const tool = tools.get(call.name)!;
    const timeoutMs = tool.timeoutMs ?? config.toolTimeoutMs;
    const t0 = this.now();
    try {
      const { value, attempts } = await withRetry(
        (attempt) =>
          withTimeout(`Tool ${call.name}`, timeoutMs, async (signal) => {
            const raw = await tool.execute(input, { runId: run.id, toolCallId: call.id, attempt, signal, data, sleep });
            const out = tool.output.safeParse(raw);
            if (!out.success) {
              throw new ValidationError('TOOL_OUTPUT_INVALID', `${call.name} returned output that failed schema validation`, {
                issues: formatIssues(out.error.issues),
              });
            }
            return out.data;
          }),
        {
          maxRetries: tool.maxRetries ?? config.toolMaxRetries,
          baseDelayMs: config.toolRetryBaseDelayMs,
          sleep,
          onAttemptFailed: async ({ attempt, error, willRetry, delayMs }) => {
            if (!willRetry) return;
            await this.emit(run.id, {
              type: 'tool_attempt_failed',
              level: 'warn',
              summary: `${call.name} attempt ${attempt} failed: ${error.message} (retrying in ${delayMs}ms)`,
              data: { toolCallId: call.id, tool: call.name, attempt, code: error.code },
            });
          },
        },
      );
      await this.emit(run.id, {
        type: 'tool_call',
        level: 'info',
        summary: `${call.name} succeeded${attempts > 1 ? ` after ${attempts} attempts` : ''}`,
        durationMs: this.now() - t0,
        data: { toolCallId: call.id, tool: call.name, input, output: value, attempts },
      });
      return { ok: true, result: value };
    } catch (err) {
      const e = toHarnessError(err);
      await this.emit(run.id, {
        type: e.code === 'TOOL_OUTPUT_INVALID' ? 'validation_error' : 'tool_error',
        level: 'error',
        summary: `${call.name} failed: ${e.message}`,
        durationMs: this.now() - t0,
        data: { toolCallId: call.id, tool: call.name, input, code: e.code, details: e.details, retryable: e.retryable },
      });
      return { ok: false, error: { code: e.code, message: e.message } };
    }
  }

  /**
   * A limit was hit. Before finishing, make one bounded, tool-less "wrap-up" LLM call so the user still gets a
   * best-effort partial answer from the evidence gathered so far. The run still ends as `limit_exceeded`.
   */
  private async limitReached(
    run: Run,
    messages: ChatMessage[],
    counters: { promptTokens: number; completionTokens: number },
    progress: () => Progress,
    fields: { errorCode: string; errorMessage: string },
  ): Promise<StepOutcome> {
    const { llm, tools, config } = this.deps;
    let finalAnswer: string | undefined;
    if (config.wrapUpOnLimit) {
      // Tool calls that never ran still need a tool reply for the conversation to be valid.
      const unanswered = pendingToolCalls(messages).map(
        (tc): ChatMessage => ({
          role: 'tool',
          toolCallId: tc.id,
          content: JSON.stringify({ ok: false, error: { code: 'NOT_EXECUTED', message: 'Not executed: the run reached its limit.' } }),
        }),
      );
      const request: ChatMessage[] = [
        ...messages,
        ...unanswered,
        {
          role: 'user',
          content: `The run has stopped: ${fields.errorMessage}. Do not call any tools. Using only the information gathered so far, give your best final answer in the usual format and state clearly what could not be checked.`,
        },
      ];
      const t0 = this.now();
      try {
        const response = await withTimeout('Wrap-up LLM call', config.wrapUpTimeoutMs, (signal) =>
          llm.chat({ messages: request, tools: tools.toLLMSpecs(), toolChoice: 'none', signal }),
        );
        counters.promptTokens += response.usage.promptTokens;
        counters.completionTokens += response.usage.completionTokens;
        finalAnswer = response.content?.trim() || undefined;
        await this.emit(run.id, {
          type: 'llm_call',
          level: 'info',
          summary: finalAnswer ? 'Wrap-up: LLM produced a partial answer after the limit' : 'Wrap-up: LLM returned no content',
          durationMs: this.now() - t0,
          data: { wrapUp: true, model: llm.model, content: response.content, finishReason: response.finishReason, usage: response.usage },
        });
      } catch (err) {
        const e = toHarnessError(err);
        await this.emit(run.id, {
          type: 'llm_error',
          level: 'warn',
          summary: `Wrap-up call failed: ${e.message}`,
          durationMs: this.now() - t0,
          data: { wrapUp: true, code: e.code },
        });
      }
      if (finalAnswer) await this.deps.store.appendMessages(run.id, [{ role: 'assistant', content: finalAnswer }]);
    }
    return this.finish(run, 'limit_exceeded', { ...progress(), ...fields, finalAnswer });
  }

  private async failMalformed(run: Run, progress: Progress): Promise<StepOutcome> {
    return this.finish(run, 'failed', {
      ...progress,
      errorCode: 'TOO_MANY_MALFORMED_RESPONSES',
      errorMessage: `LLM produced ${progress.malformedCount} malformed responses (limit ${this.deps.config.maxMalformedResponses})`,
    });
  }

  private async finish(
    run: Run,
    status: Extract<RunStatus, 'completed' | 'failed' | 'limit_exceeded'>,
    fields: Partial<Progress> & { finalAnswer?: string; errorCode?: string; errorMessage?: string },
    expected: RunStatus[] = ['running'],
  ): Promise<StepOutcome> {
    const ok = await this.deps.store.updateRun(run.id, { status, ...fields, completedAt: new Date(this.now()).toISOString() }, expected);
    if (!ok) return 'finished';
    const event: NewEvent =
      status === 'completed'
        ? { type: 'run_completed', level: 'info', summary: 'Run completed with a final answer' }
        : status === 'limit_exceeded'
          ? { type: 'limit_exceeded', level: 'warn', summary: fields.errorMessage!, data: { code: fields.errorCode, partialAnswer: Boolean(fields.finalAnswer) } }
          : { type: 'run_failed', level: 'error', summary: fields.errorMessage!, data: { code: fields.errorCode } };
    await this.emit(run.id, event);
    return 'finished';
  }

  private async emit(runId: string, event: NewEvent): Promise<RunEvent> {
    const stored = await this.deps.store.appendEvent(runId, event);
    this.deps.logger.log(event.level, event.summary, {
      run_id: runId,
      seq: stored.seq,
      event: event.type,
      duration_ms: event.durationMs ?? undefined,
      data: event.data,
    });
    return stored;
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Tool calls from the latest assistant message that have no tool result yet. */
export function pendingToolCalls(messages: ChatMessage[]): ToolCall[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant') continue;
    const answered = new Set(messages.slice(i + 1).flatMap((x) => (x.role === 'tool' ? [x.toolCallId] : [])));
    return (m.toolCalls ?? []).filter((tc) => !answered.has(tc.id));
  }
  return [];
}

function allToolCalls(messages: ChatMessage[]): Array<{ id: string; fingerprint: string }> {
  const calls = messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []) : []));
  return calls.map((tc) => {
    let args: unknown = tc.arguments;
    try {
      args = JSON.parse(tc.arguments || '{}');
    } catch {
      // keep raw string; still comparable
    }
    return { id: tc.id, fingerprint: `${tc.name}:${stableStringify(args)}` };
  });
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function formatIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Array<{ path: string; message: string }> {
  return issues.map((i) => ({ path: i.path.map(String).join('.') || '(root)', message: i.message }));
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}...[truncated ${text.length - max} chars]`;
}

export { HarnessError };
