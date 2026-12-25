import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ConflictError, LLMRequestError, MalformedLLMResponseError, NotFoundError } from '../src/worker/harness/errors';
import { pendingToolCalls } from '../src/worker/harness/harness';
import { createToolRegistry, defaultTools } from '../src/worker/tools';
import { defineTool, ToolRegistry, type ToolDefinition } from '../src/worker/tools/registry';
import { call, createFixture, toolResults } from './helpers';

const eventTypes = async (f: ReturnType<typeof createFixture>, runId: string) => (await f.store.listEvents(runId)).map((e) => e.type);

describe('successful execution', () => {
  it('runs the LLM-tool loop to a final answer and records state and trace', async () => {
    const f = createFixture([
      {
        toolCalls: [call('get_service_status', { service_name: 'auth-service' }), call('search_knowledge_base', { query: 'auth-service latency' })],
      },
      (req) => {
        const results = req.messages.filter((m) => m.role === 'tool');
        expect(results).toHaveLength(2);
        return { content: 'auth-service is degraded; follow kb-003.', toolCalls: [], reasoningContent: null, finishReason: 'stop', usage: { promptTokens: 100, completionTokens: 20 } };
      },
    ]);

    const run = await f.harness.startRun({ objective: 'Why is login slow?' });
    expect(await f.harness.runUntilIdle(run.id)).toBe('finished');

    const final = (await f.store.getRun(run.id))!;
    expect(final).toMatchObject({ status: 'completed', finalAnswer: 'auth-service is degraded; follow kb-003.', stepCount: 2, malformedCount: 0 });
    expect(final.promptTokens).toBe(110);
    expect(final.completedAt).not.toBeNull();

    const [status, kb] = toolResults(f.llm, 1);
    expect(status).toMatchObject({ ok: true, result: { service: 'auth-service', status: 'degraded' } });
    expect(kb!.result.results[0].id).toBe('kb-003');

    expect(await eventTypes(f, run.id)).toEqual(['run_started', 'llm_call', 'tool_call', 'tool_call', 'llm_call', 'run_completed']);
    const messages = await f.store.getMessages(run.id);
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'assistant']);
  });

  it('persists counters in the same update as the terminal status', async () => {
    const f = createFixture([{ toolCalls: [call('get_service_status', { service_name: 'api-gateway' })] }, { reply: 'ok' }]);
    const patches: Array<Record<string, unknown>> = [];
    const original = f.store.updateRun.bind(f.store);
    f.store.updateRun = async (id, patch, expected) => {
      patches.push({ ...patch });
      return original(id, patch, expected);
    };
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect(patches.find((p) => p.status === 'completed')).toMatchObject({ stepCount: 2, promptTokens: 20, completionTokens: 10 });
  });

  it('assigns unique tool call ids even if the provider reuses them', async () => {
    const f = createFixture([
      { toolCalls: [{ id: 'dup', ...call('get_service_status', { service_name: 'api-gateway' }) }] },
      { toolCalls: [{ id: 'dup', ...call('get_service_status', { service_name: 'orders-service' }) }] },
      { reply: 'done' },
    ]);
    const run = await f.harness.startRun({ objective: 'check' });
    await f.harness.runUntilIdle(run.id);
    const ids = (await f.store.getMessages(run.id)).flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((t) => t.id) : []));
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain('dup');
  });
});

describe('tool failures', () => {
  it('reports a non-retryable tool error back to the LLM without retrying', async () => {
    const f = createFixture([{ toolCalls: [call('get_service_status', { service_name: 'unknown-svc' })] }, { reply: 'That service does not exist.' }]);
    const run = await f.harness.startRun({ objective: 'status of unknown-svc' });
    await f.harness.runUntilIdle(run.id);

    const [result] = toolResults(f.llm, 1);
    expect(result).toMatchObject({ ok: false, error: { code: 'SERVICE_NOT_FOUND' } });
    expect(result!.error.message).toContain('auth-service');
    expect(await eventTypes(f, run.id)).toContain('tool_error');
    expect(await eventTypes(f, run.id)).not.toContain('tool_attempt_failed');
    expect((await f.store.getRun(run.id))!.status).toBe('completed');
  });

  it('retries transient tool errors with backoff and succeeds', async () => {
    const f = createFixture([{ toolCalls: [call('get_service_status', { service_name: 'payments-api' })] }, { reply: 'payments ok' }]);
    const run = await f.harness.startRun({ objective: 'payments status' });
    await f.harness.runUntilIdle(run.id);

    const events = await f.store.listEvents(run.id);
    expect(events.find((e) => e.type === 'tool_attempt_failed')?.summary).toContain('HTTP 503');
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ data: { attempts: 2 } });
    expect(toolResults(f.llm, 1)[0]).toMatchObject({ ok: true, result: { service: 'payments-api' } });
    expect(f.sleeps).toEqual([1]);
  });

  it('times out a hanging tool, retries, then returns a TIMEOUT error to the LLM', async () => {
    const f = createFixture([{ toolCalls: [call('get_service_status', { service_name: 'legacy-billing' })] }, { reply: 'billing status unknown' }], {
      config: { toolMaxRetries: 2 },
    });
    const run = await f.harness.startRun({ objective: 'billing status' });
    await f.harness.runUntilIdle(run.id);

    const events = await f.store.listEvents(run.id);
    expect(events.filter((e) => e.type === 'tool_attempt_failed')).toHaveLength(2);
    expect(events.find((e) => e.type === 'tool_error')).toMatchObject({ data: { code: 'TIMEOUT' } });
    expect(toolResults(f.llm, 1)[0]).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(f.sleeps).toEqual([1, 2]);
    expect((await f.store.getRun(run.id))!.status).toBe('completed');
  });

  it('rejects tool output that violates the output schema and does not retry it', async () => {
    let calls = 0;
    const broken = defineTool({
      name: 'broken_tool',
      description: 'returns bad data',
      input: z.object({}),
      output: z.object({ value: z.number() }),
      requiresApproval: false,
      async execute() {
        calls++;
        return { value: 'not-a-number' } as unknown as { value: number };
      },
    });
    const f = createFixture([{ toolCalls: [call('broken_tool', {})] }, { reply: 'tool is broken' }], {
      tools: new ToolRegistry([...defaultTools, broken as ToolDefinition]),
    });
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);

    expect(calls).toBe(1);
    expect(toolResults(f.llm, 1)[0]).toMatchObject({ ok: false, error: { code: 'TOOL_OUTPUT_INVALID' } });
    expect((await f.store.listEvents(run.id)).some((e) => e.type === 'validation_error' && e.level === 'error')).toBe(true);
  });
});

describe('malformed LLM responses', () => {
  it.each([
    ['INVALID_JSON', call('get_service_status', '{"service_name": "auth-')],
    ['INVALID_ARGUMENTS', call('get_service_status', { service_name: 'Auth Service' })],
    ['INVALID_ARGUMENTS', call('create_incident', { title: 'x', severity: 'urgent' })],
    ['UNKNOWN_TOOL', call('restart_service', { service_name: 'auth-service' })],
  ])('feeds %s back to the LLM so it can self-correct', async (code, badCall) => {
    const f = createFixture([{ toolCalls: [badCall] }, { reply: 'recovered' }]);
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);

    expect(toolResults(f.llm, 1)[0]).toMatchObject({ ok: false, error: { code } });
    const final = (await f.store.getRun(run.id))!;
    expect(final).toMatchObject({ status: 'completed', malformedCount: 1 });
    expect(f.data.incidents).toHaveLength(0);
  });

  it('nudges the LLM after an empty response', async () => {
    const f = createFixture([{ reply: '   ' }, { reply: 'final' }]);
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'completed', finalAnswer: 'final', malformedCount: 1 });
    expect(f.llm.requests[1]!.messages.at(-1)).toMatchObject({ role: 'user' });
  });

  it('fails the run after too many malformed responses', async () => {
    const bad = { toolCalls: [call('get_service_status', 'not json')] };
    const f = createFixture([bad, bad, bad], { config: { maxMalformedResponses: 2 } });
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'failed', errorCode: 'TOO_MANY_MALFORMED_RESPONSES', malformedCount: 3 });
    expect(f.llm.remaining).toBe(0);
  });

  it('retries when the provider returns a structurally malformed response', async () => {
    const f = createFixture([{ throw: new MalformedLLMResponseError('missing choices') }, { reply: 'ok' }]);
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'completed', malformedCount: 1 });
    expect(await eventTypes(f, run.id)).toContain('llm_malformed');
  });
});

describe('LLM errors', () => {
  it('retries transient provider errors', async () => {
    const f = createFixture([{ throw: new LLMRequestError('HTTP 503', 503, true) }, { throw: new LLMRequestError('HTTP 429', 429, true) }, { reply: 'ok' }]);
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect((await f.store.getRun(run.id))!.status).toBe('completed');
    expect(f.sleeps).toEqual([1, 2]);
  });

  it('fails immediately on non-retryable provider errors', async () => {
    const f = createFixture([{ throw: new LLMRequestError('HTTP 401', 401, false) }, { reply: 'never' }]);
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'failed', errorCode: 'LLM_HTTP_401' });
    expect(f.llm.remaining).toBe(1);
  });

  it('times out a hanging LLM call and fails after retries', async () => {
    const f = createFixture([{ hang: true }, { hang: true }], { config: { llmTimeoutMs: 20, llmMaxRetries: 1 } });
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'failed', errorCode: 'LLM_TIMEOUT' });
  });
});

describe('approval for create_incident', () => {
  const incidentCall = call('create_incident', {
    title: 'notification-service: all deliveries failing',
    description: 'Email provider returns 503 since 04:10 UTC.',
    severity: 'critical',
  });

  async function pausedRun() {
    const f = createFixture([{ toolCalls: [call('get_service_status', { service_name: 'notification-service' }), incidentCall] }, (req) => ({
      content: `final: ${req.messages.at(-1)!.role === 'tool' ? (req.messages.at(-1) as { content: string }).content : ''}`,
      toolCalls: [],
      reasoningContent: null,
      finishReason: 'stop',
      usage: { promptTokens: 1, completionTokens: 1 },
    })]);
    const run = await f.harness.startRun({ objective: 'notification-service is down, open an incident' });
    expect(await f.harness.runUntilIdle(run.id)).toBe('paused');
    return { f, run };
  }

  it('pauses before calling create_incident and does not create anything', async () => {
    const { f, run } = await pausedRun();
    expect((await f.store.getRun(run.id))!.status).toBe('awaiting_approval');
    const [approval] = await f.store.listApprovals(run.id);
    expect(approval).toMatchObject({ status: 'pending', toolName: 'create_incident', args: { severity: 'critical' } });
    expect(f.data.incidents).toHaveLength(0);
    // The non-gated call in the same batch already ran.
    expect(await eventTypes(f, run.id)).toEqual(['run_started', 'llm_call', 'tool_call', 'approval_requested']);
    // Stepping again while paused is a no-op.
    expect(await f.harness.step(run.id)).toBe('paused');
    expect(f.llm.requests).toHaveLength(1);
  });

  it('executes the tool after approval and completes', async () => {
    const { f, run } = await pausedRun();
    const [pending] = await f.store.listApprovals(run.id);
    const decided = await f.harness.decideApproval(run.id, pending!.id, 'approve', 'go ahead');
    expect(decided).toMatchObject({ status: 'approved', comment: 'go ahead' });

    expect(await f.harness.runUntilIdle(run.id)).toBe('finished');
    expect(f.data.incidents).toHaveLength(1);
    expect(f.data.incidents[0]).toMatchObject({ severity: 'critical', runId: run.id });
    const final = (await f.store.getRun(run.id))!;
    expect(final.status).toBe('completed');
    expect(final.finalAnswer).toContain(f.data.incidents[0]!.id);
  });

  it('does not execute the tool when rejected and tells the LLM', async () => {
    const { f, run } = await pausedRun();
    const [pending] = await f.store.listApprovals(run.id);
    await f.harness.decideApproval(run.id, pending!.id, 'reject', 'not an incident yet');
    await f.harness.runUntilIdle(run.id);

    expect(f.data.incidents).toHaveLength(0);
    const last = toolResults(f.llm, 1).at(-1);
    expect(last).toMatchObject({ ok: false, error: { code: 'APPROVAL_REJECTED' } });
    expect(last!.error.message).toContain('not an incident yet');
    expect((await f.store.getRun(run.id))!.status).toBe('completed');
  });

  it('guards approval decisions', async () => {
    const { f, run } = await pausedRun();
    const [pending] = await f.store.listApprovals(run.id);
    await expect(f.harness.decideApproval('other-run', pending!.id, 'approve', null)).rejects.toBeInstanceOf(NotFoundError);
    await f.harness.decideApproval(run.id, pending!.id, 'approve', null);
    await expect(f.harness.decideApproval(run.id, pending!.id, 'reject', null)).rejects.toBeInstanceOf(ConflictError);
  });

  it('can be cancelled while awaiting approval', async () => {
    const { f, run } = await pausedRun();
    await f.harness.cancel(run.id);
    expect(await f.harness.step(run.id)).toBe('finished');
    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'cancelled', errorCode: 'CANCELLED' });
    await expect(f.harness.cancel(run.id)).rejects.toBeInstanceOf(ConflictError);
    expect(f.data.incidents).toHaveLength(0);
  });
});

describe('execution limits', () => {
  it('stops at the step limit when the LLM never finishes', async () => {
    let n = 0;
    const looping = () => ({
      content: null,
      toolCalls: [{ id: 'x', name: 'search_knowledge_base', arguments: JSON.stringify({ query: `attempt ${n++}` }) }],
      reasoningContent: null,
      finishReason: 'tool_calls',
      usage: { promptTokens: 1, completionTokens: 1 },
    });
    const f = createFixture(Array.from({ length: 10 }, () => looping));
    const run = await f.harness.startRun({ objective: 'loop forever', maxSteps: 3 });
    expect(await f.harness.runUntilIdle(run.id)).toBe('finished');

    expect((await f.store.getRun(run.id))!).toMatchObject({ status: 'limit_exceeded', errorCode: 'MAX_STEPS_EXCEEDED', stepCount: 3 });
    // 3 budgeted steps + 1 tool-less wrap-up call; the model kept asking for tools, so there is no partial answer.
    expect(f.llm.requests).toHaveLength(4);
    expect(f.llm.requests[3]!.toolChoice).toBe('none');
    expect((await f.store.getRun(run.id))!.finalAnswer).toBeNull();
    expect((await eventTypes(f, run.id)).at(-1)).toBe('limit_exceeded');
  });

  it('tells the model its step budget in the system prompt', async () => {
    const f = createFixture([{ reply: 'ok' }]);
    const run = await f.harness.startRun({ objective: 'x', maxSteps: 3 });
    const [system] = await f.store.getMessages(run.id);
    expect(system!.content).toContain('at most 3 responses');
  });

  it('produces a best-effort partial answer when a limit is reached', async () => {
    const f = createFixture([
      { toolCalls: [call('get_service_status', { service_name: 'auth-service' })] },
      (req) => {
        expect(req.toolChoice).toBe('none');
        expect(req.messages.at(-1)).toMatchObject({ role: 'user' });
        expect(req.messages.at(-2)).toMatchObject({ role: 'tool' });
        return { content: 'Partial: auth-service is degraded.', toolCalls: [], reasoningContent: null, finishReason: 'stop', usage: { promptTokens: 7, completionTokens: 3 } };
      },
    ]);
    const run = await f.harness.startRun({ objective: 'report', maxSteps: 1 });
    await f.harness.runUntilIdle(run.id);
    const final = (await f.store.getRun(run.id))!;
    expect(final).toMatchObject({ status: 'limit_exceeded', errorCode: 'MAX_STEPS_EXCEEDED', finalAnswer: 'Partial: auth-service is degraded.', stepCount: 1 });
    expect(final.promptTokens).toBe(17);
  });

  it('answers unexecuted tool calls when the time budget runs out mid-batch, and survives a failing wrap-up', async () => {
    const f = createFixture([
      { toolCalls: [call('get_service_status', { service_name: 'api-gateway' })] },
      (req) => {
        const last = req.messages.at(-2) as { role: string; content: string };
        expect(last.role).toBe('tool');
        expect(JSON.parse(last.content).error.code).toBe('NOT_EXECUTED');
        throw new Error('provider down');
      },
    ]);
    const run = await f.harness.startRun({ objective: 'x', maxDurationMs: 1_000 });
    expect(await f.harness.step(run.id)).toBe('continue');
    await f.store.updateRun(run.id, { activeMs: 2_000 });
    await f.harness.runUntilIdle(run.id);
    const final = (await f.store.getRun(run.id))!;
    expect(final).toMatchObject({ status: 'limit_exceeded', errorCode: 'MAX_DURATION_EXCEEDED', finalAnswer: null });
    expect((await f.store.listEvents(run.id)).some((e) => e.type === 'llm_error' && (e.data as { wrapUp?: boolean }).wrapUp)).toBe(true);
  });

  it('stops when the time budget is exhausted', async () => {
    let clock = 0;
    const f = createFixture(
      Array.from({ length: 10 }, (_, i) => ({ toolCalls: [call('search_knowledge_base', { query: `q${i}` })] })),
      { now: () => (clock += 400) },
    );
    const run = await f.harness.startRun({ objective: 'slow', maxDurationMs: 1_000, maxSteps: 50 });
    await f.harness.runUntilIdle(run.id);
    const final = (await f.store.getRun(run.id))!;
    expect(final).toMatchObject({ status: 'limit_exceeded', errorCode: 'MAX_DURATION_EXCEEDED' });
    expect(final.activeMs).toBeGreaterThanOrEqual(1_000);
  });

  it('blocks identical repeated tool calls (loop guard)', async () => {
    const same = { toolCalls: [call('get_service_status', { service_name: 'api-gateway' })] };
    const f = createFixture([same, same, same, { reply: 'ok' }], { config: { maxIdenticalToolCalls: 2 } });
    const run = await f.harness.startRun({ objective: 'x' });
    await f.harness.runUntilIdle(run.id);
    const events = await f.store.listEvents(run.id);
    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'guard_triggered')).toHaveLength(1);
    expect(toolResults(f.llm, 3).at(-1)).toMatchObject({ ok: false, error: { code: 'REPEATED_TOOL_CALL' } });
  });
});

describe('pendingToolCalls', () => {
  it('returns unanswered calls of the latest assistant message only', () => {
    expect(
      pendingToolCalls([
        { role: 'user', content: 'x' },
        { role: 'assistant', content: null, toolCalls: [{ id: 'a', name: 't', arguments: '{}' }, { id: 'b', name: 't', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'a', content: '{}' },
      ]).map((c) => c.id),
    ).toEqual(['b']);
  });
});

it('exposes JSON schemas for every tool', () => {
  const specs = createToolRegistry().toLLMSpecs();
  expect(specs.map((s) => s.name)).toEqual(['search_knowledge_base', 'get_service_status', 'create_incident']);
  expect(specs[2]!.parameters).toMatchObject({ type: 'object', required: ['title', 'description', 'severity'] });
  expect(specs[2]!.description).toContain('Requires human approval');
});
