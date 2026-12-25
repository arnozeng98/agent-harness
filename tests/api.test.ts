import { describe, expect, it } from 'vitest';
import { createApp } from '../src/worker/app';
import { loadConfig, type AppEnv, type Services } from '../src/worker/services';
import { createToolRegistry } from '../src/worker/tools';
import type { ScriptStep } from '../src/worker/llm/scripted';
import { call, createFixture } from './helpers';

function setup(script: ScriptStep[], env: Partial<AppEnv> = {}) {
  const f = createFixture(script);
  const config = loadConfig({ LLM_API_KEY: 'k', ...env });
  const scheduled: string[] = [];
  const services: Services = {
    config,
    store: f.store,
    data: f.data,
    tools: createToolRegistry(),
    harness: f.harness,
    logger: { log() {}, child() { return this; } },
    // Runs the loop inline instead of via a Durable Object alarm.
    executor: {
      async schedule(runId) {
        scheduled.push(runId);
        await f.harness.runUntilIdle(runId);
      },
    },
  };
  const app = createApp(() => services);
  const request = (path: string, init: RequestInit & { json?: unknown } = {}) =>
    app.request(
      path,
      {
        ...init,
        body: init.json === undefined ? init.body : JSON.stringify(init.json),
        headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
      },
      env as AppEnv,
    );
  return { f, request, scheduled };
}

const incidentScript: ScriptStep[] = [
  { toolCalls: [call('create_incident', { title: 'notification-service outage', description: 'All deliveries failing since 04:10', severity: 'critical' })] },
  { reply: 'Incident created.' },
];

describe('API', () => {
  it('creates a run, executes it and returns the trace', async () => {
    const { request } = setup([{ reply: 'All good.' }]);
    const res = await request('/api/runs', { method: 'POST', json: { objective: 'Is everything ok?' } });
    expect(res.status).toBe(202);
    const { run } = (await res.json()) as any;

    const detail = (await (await request(`/api/runs/${run.id}`)).json()) as any;
    expect(detail.run).toMatchObject({ status: 'completed', finalAnswer: 'All good.' });
    expect(detail.events.map((e: any) => e.type)).toEqual(['run_started', 'llm_call', 'run_completed']);

    const incremental = (await (await request(`/api/runs/${run.id}/events?after=2`)).json()) as any;
    expect(incremental.events.map((e: any) => e.seq)).toEqual([3]);

    const list = (await (await request('/api/runs')).json()) as any;
    expect(list.runs).toHaveLength(1);
  });

  it.each([
    [{}, 'VALIDATION_ERROR'],
    [{ objective: 'x' }, 'VALIDATION_ERROR'],
    [{ objective: 'valid objective', maxSteps: 0 }, 'VALIDATION_ERROR'],
    [{ objective: 'valid objective', maxSteps: 99 }, 'VALIDATION_ERROR'],
    [{ objective: 'valid objective', unknown: 1 }, 'VALIDATION_ERROR'],
  ])('rejects invalid run input %j', async (body, code) => {
    const { request, scheduled } = setup([]);
    const res = await request('/api/runs', { method: 'POST', json: body });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe(code);
    expect(scheduled).toHaveLength(0);
  });

  it('rejects malformed JSON bodies', async () => {
    const { request } = setup([]);
    const res = await request('/api/runs', { method: 'POST', body: '{nope' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe('INVALID_JSON');
  });

  it('returns 503 when no LLM key is configured', async () => {
    const { request } = setup([], { LLM_API_KEY: '' });
    const res = await request('/api/runs', { method: 'POST', json: { objective: 'check status' } });
    expect(res.status).toBe(503);
  });

  it('runs the approval flow over HTTP', async () => {
    const { f, request } = setup(incidentScript);
    const { run } = (await (await request('/api/runs', { method: 'POST', json: { objective: 'open an incident' } })).json()) as any;

    const paused = (await (await request(`/api/runs/${run.id}`)).json()) as any;
    expect(paused.run.status).toBe('awaiting_approval');
    const approvalId = paused.approvals[0].id;

    const bad = await request(`/api/runs/${run.id}/approvals/${approvalId}`, { method: 'POST', json: { decision: 'maybe' } });
    expect(bad.status).toBe(400);

    const ok = await request(`/api/runs/${run.id}/approvals/${approvalId}`, { method: 'POST', json: { decision: 'approve' } });
    expect(ok.status).toBe(200);
    expect(f.data.incidents).toHaveLength(1);

    const again = await request(`/api/runs/${run.id}/approvals/${approvalId}`, { method: 'POST', json: { decision: 'approve' } });
    expect(again.status).toBe(409);

    const done = (await (await request(`/api/runs/${run.id}`)).json()) as any;
    expect(done.run.status).toBe('completed');
    const incidents = (await (await request('/api/incidents')).json()) as any;
    expect(incidents.incidents).toHaveLength(1);
  });

  it('cancels a paused run', async () => {
    const { f, request } = setup(incidentScript);
    const { run } = (await (await request('/api/runs', { method: 'POST', json: { objective: 'open an incident' } })).json()) as any;
    const res = await request(`/api/runs/${run.id}/cancel`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).run.status).toBe('cancelled');
    expect((await request(`/api/runs/${run.id}/cancel`, { method: 'POST' })).status).toBe(409);
    expect((await request(`/api/runs/${run.id}/resume`, { method: 'POST' })).status).toBe(409);
    expect(f.data.incidents).toHaveLength(0);
  });

  it('returns 404 for unknown runs and routes', async () => {
    const { request } = setup([]);
    expect((await request('/api/runs/missing')).status).toBe(404);
    expect((await request('/api/runs/missing/approvals/x', { method: 'POST', json: { decision: 'approve' } })).status).toBe(404);
    expect((await request('/api/nope')).status).toBe(404);
  });

  it('enforces ACCESS_TOKEN when configured', async () => {
    const { request } = setup([], { ACCESS_TOKEN: 'secret' });
    expect((await request('/api/health')).status).toBe(200);
    expect((await request('/api/runs')).status).toBe(401);
    expect((await request('/api/runs', { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
    expect((await request('/api/runs', { headers: { authorization: 'Bearer secret' } })).status).toBe(200);
  });

  it('serves tool metadata and mock data', async () => {
    const { request } = setup([]);
    const tools = (await (await request('/api/tools')).json()) as any;
    expect(tools.tools.find((t: any) => t.name === 'create_incident').requiresApproval).toBe(true);
    const services = (await (await request('/api/services')).json()) as any;
    expect(services.services.length).toBeGreaterThan(5);
  });
});
