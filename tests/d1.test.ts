// Integration tests against a real D1 (SQLite in workerd via Miniflare): migrations, SQL and the
// full harness loop including the approval flow and idempotent incident creation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSeedStatements } from '../scripts/build-seed';
import { D1OpsData } from '../src/worker/data/d1-ops-data';
import { D1RunStore } from '../src/worker/data/d1-run-store';
import { AgentHarness } from '../src/worker/harness/harness';
import { silentLogger } from '../src/worker/harness/logger';
import { ScriptedLLM } from '../src/worker/llm/scripted';
import { createToolRegistry } from '../src/worker/tools';
import { call, TEST_CONFIG } from './helpers';

let mf: Miniflare;
let db: D1Database;

beforeAll(async () => {
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'test',
          compatibilityDate: '2026-12-01',
          env: { DB: { type: 'd1' } },
          manifest: {
            mainModule: 'index.js',
            modules: { 'index.js': { type: 'esm', contents: 'export default { fetch() { return new Response(null) } }' } },
          },
        },
      },
    ],
  });
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  const migration = readFileSync(join(import.meta.dirname, '../migrations/0001_init.sql'), 'utf8');
  const statements = migration
    .split(/;\s*$/m)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
  await db.batch([...statements, ...buildSeedStatements()].map((s) => db.prepare(s)));
});

afterAll(async () => {
  await mf?.dispose();
});

function harnessWith(script: ConstructorParameters<typeof ScriptedLLM>[0]) {
  const store = new D1RunStore(db);
  const data = new D1OpsData(db);
  const llm = new ScriptedLLM(script);
  const harness = new AgentHarness({ store, data, llm, tools: createToolRegistry(), config: TEST_CONFIG, logger: silentLogger, sleep: async () => {} });
  return { store, data, llm, harness };
}

describe('D1 persistence', () => {
  it('loads the seeded mock dataset', async () => {
    const data = new D1OpsData(db);
    expect((await data.listServices()).length).toBe(9);
    expect(await data.getService('auth-service')).toMatchObject({ status: 'degraded', dependencies: ['database-primary', 'session-cache'] });
    expect((await data.listKbDocuments()).length).toBe(12);
  });

  it('runs the full loop with approval against D1', async () => {
    const { store, data, harness } = harnessWith([
      {
        toolCalls: [
          call('get_service_status', { service_name: 'notification-service' }),
          call('create_incident', { title: 'notification-service: deliveries failing', description: 'Provider 503 since 04:10 UTC', severity: 'critical' }),
        ],
      },
      { reply: 'Incident opened.' },
    ]);
    const run = await harness.startRun({ objective: 'notification-service is down' });
    expect(await harness.runUntilIdle(run.id)).toBe('paused');

    const [approval] = await store.listApprovals(run.id);
    expect(approval).toMatchObject({ status: 'pending', toolName: 'create_incident', args: { severity: 'critical' } });
    await harness.decideApproval(run.id, approval!.id, 'approve', null);
    expect(await harness.runUntilIdle(run.id)).toBe('finished');

    const final = (await store.getRun(run.id))!;
    expect(final).toMatchObject({ status: 'completed', stepCount: 2, finalAnswer: 'Incident opened.' });
    const events = await store.listEvents(run.id);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events.map((e) => e.type)).toEqual([
      'run_started',
      'llm_call',
      'tool_call',
      'approval_requested',
      'approval_decided',
      'tool_call',
      'llm_call',
      'run_completed',
    ]);
    const messages = await store.getMessages(run.id);
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'assistant']);
    const incidents = (await data.listIncidents()).filter((i) => i.runId === run.id);
    expect(incidents).toHaveLength(1);
  });

  it('creates incidents idempotently', async () => {
    const data = new D1OpsData(db);
    const input = { title: 'dup test', description: 'same key twice', severity: 'low' as const, runId: null, idempotencyKey: 'run-x:call-y' };
    const first = await data.createIncident(input);
    const second = await data.createIncident(input);
    expect(first.created).toBe(true);
    expect(second).toMatchObject({ created: false, incident: { id: first.incident.id } });
  });

  it('applies conditional status updates atomically', async () => {
    const store = new D1RunStore(db);
    const run = await store.createRun({ id: crypto.randomUUID(), objective: 'x', model: 'm', maxSteps: 3, maxDurationMs: 1000 }, []);
    expect(await store.updateRun(run.id, { status: 'cancelled' }, ['running'])).toBe(true);
    expect(await store.updateRun(run.id, { status: 'completed' }, ['running'])).toBe(false);
    expect((await store.getRun(run.id))!.status).toBe('cancelled');
    const approval = await store.createApproval({ runId: run.id, toolCallId: 'c', toolName: 't', args: {} });
    expect((await store.createApproval({ runId: run.id, toolCallId: 'c', toolName: 't', args: {} })).id).toBe(approval.id);
    expect(await store.decideApproval(approval.id, 'approved', null)).toBe(true);
    expect(await store.decideApproval(approval.id, 'rejected', null)).toBe(false);
  });
});
