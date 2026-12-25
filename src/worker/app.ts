import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { RunDetail } from '../shared/types';
import { HarnessError } from './harness/errors';
import type { AppEnv, Services } from './services';

type HonoEnv = { Bindings: AppEnv; Variables: { services: Services; requestId: string } };

const createRunSchema = z
  .object({
    objective: z.string().trim().min(3).max(2000),
    maxSteps: z.number().int().min(1).optional(),
    maxDurationMs: z.number().int().min(1_000).optional(),
  })
  .strict();

const decisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(500).optional(),
  })
  .strict();

class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 503,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function parseBody<T extends z.ZodType>(c: Context<HonoEnv>, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Request body failed validation', z.flattenError(parsed.error));
  return parsed.data;
}

export function createApp(resolveServices: (env: AppEnv) => Services) {
  const app = new Hono<HonoEnv>().basePath('/api');

  app.use('*', async (c, next) => {
    const requestId = c.req.header('cf-ray') ?? crypto.randomUUID();
    c.set('requestId', requestId);
    c.set('services', resolveServices(c.env));
    const t0 = Date.now();
    await next();
    c.header('x-request-id', requestId);
    c.get('services').logger.log('info', 'http_request', {
      request_id: requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      duration_ms: Date.now() - t0,
    });
  });

  // Optional shared-secret auth: enabled only when ACCESS_TOKEN is configured.
  app.use('*', async (c, next) => {
    const token = c.env.ACCESS_TOKEN;
    if (token && c.req.path !== '/api/health') {
      const provided = c.req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? c.req.header('x-access-token');
      if (provided !== token) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid access token');
    }
    await next();
  });

  app.onError((err, c) => {
    const requestId = c.get('requestId');
    if (err instanceof HttpError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details, requestId } }, err.status);
    }
    if (err instanceof HarnessError) {
      const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'CONFLICT' ? 409 : 500;
      return c.json({ error: { code: err.code, message: err.message, details: err.details, requestId } }, status);
    }
    c.get('services')?.logger.log('error', 'unhandled_error', { request_id: requestId, error: String(err), stack: (err as Error).stack });
    return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId } }, 500);
  });

  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: `No route for ${c.req.method} ${c.req.path}` } }, 404));

  app.get('/health', (c) => {
    const { config } = c.get('services');
    return c.json({ ok: true, model: config.llmModel, llmConfigured: config.llmConfigured, authEnabled: Boolean(c.env.ACCESS_TOKEN) });
  });

  app.get('/config', (c) => {
    const { config } = c.get('services');
    return c.json({
      model: config.llmModel,
      defaults: { maxSteps: config.harness.defaultMaxSteps, maxDurationMs: config.harness.defaultMaxDurationMs },
      limits: config.limits,
      harness: config.harness,
    });
  });

  app.get('/tools', (c) => {
    const { tools, config } = c.get('services');
    return c.json({ tools: tools.describe({ timeoutMs: config.harness.toolTimeoutMs, maxRetries: config.harness.toolMaxRetries }) });
  });

  app.post('/runs', async (c) => {
    const { harness, executor, config } = c.get('services');
    const body = await parseBody(c, createRunSchema);
    if (body.maxSteps !== undefined && body.maxSteps > config.limits.maxSteps) {
      throw new HttpError(400, 'VALIDATION_ERROR', `maxSteps must be <= ${config.limits.maxSteps}`);
    }
    if (body.maxDurationMs !== undefined && body.maxDurationMs > config.limits.maxDurationMs) {
      throw new HttpError(400, 'VALIDATION_ERROR', `maxDurationMs must be <= ${config.limits.maxDurationMs}`);
    }
    if (!config.llmConfigured) throw new HttpError(503, 'LLM_NOT_CONFIGURED', 'LLM_API_KEY is not configured on the server');
    const run = await harness.startRun(body);
    await executor.schedule(run.id);
    return c.json({ run }, 202);
  });

  app.get('/runs', async (c) => {
    const limit = z.coerce.number().int().min(1).max(100).catch(20).parse(c.req.query('limit'));
    const before = c.req.query('before') || undefined;
    const runs = await c.get('services').store.listRuns({ limit, before });
    return c.json({ runs, nextCursor: runs.length === limit ? runs.at(-1)!.createdAt : null });
  });

  app.get('/runs/:id', async (c) => {
    const { store } = c.get('services');
    const id = c.req.param('id');
    const run = await store.getRun(id);
    if (!run) throw new HttpError(404, 'NOT_FOUND', `Run ${id} not found`);
    const [events, approvals] = await Promise.all([store.listEvents(id), store.listApprovals(id)]);
    return c.json({ run, events, approvals } satisfies RunDetail);
  });

  app.get('/runs/:id/events', async (c) => {
    const { store } = c.get('services');
    const id = c.req.param('id');
    const after = z.coerce.number().int().min(0).catch(0).parse(c.req.query('after'));
    const run = await store.getRun(id);
    if (!run) throw new HttpError(404, 'NOT_FOUND', `Run ${id} not found`);
    return c.json({ run, events: await store.listEvents(id, after) });
  });

  app.get('/runs/:id/messages', async (c) => {
    const { store } = c.get('services');
    const id = c.req.param('id');
    if (!(await store.getRun(id))) throw new HttpError(404, 'NOT_FOUND', `Run ${id} not found`);
    return c.json({ messages: await store.getMessages(id) });
  });

  app.post('/runs/:id/approvals/:approvalId', async (c) => {
    const { harness, executor } = c.get('services');
    const { decision, comment } = await parseBody(c, decisionSchema);
    const runId = c.req.param('id');
    const approval = await harness.decideApproval(runId, c.req.param('approvalId'), decision, comment ?? null);
    await executor.schedule(runId);
    return c.json({ approval });
  });

  app.post('/runs/:id/cancel', async (c) => {
    const run = await c.get('services').harness.cancel(c.req.param('id'));
    return c.json({ run });
  });

  // Re-schedules a run that is still `running` (e.g. if scheduling failed after a crash). Safe to call repeatedly.
  app.post('/runs/:id/resume', async (c) => {
    const { store, executor } = c.get('services');
    const id = c.req.param('id');
    const run = await store.getRun(id);
    if (!run) throw new HttpError(404, 'NOT_FOUND', `Run ${id} not found`);
    if (run.status !== 'running') throw new HttpError(409, 'CONFLICT', `Run is ${run.status}; only running runs can be resumed`);
    await executor.schedule(id);
    return c.json({ run }, 202);
  });

  app.get('/services', async (c) => c.json({ services: await c.get('services').data.listServices() }));
  app.get('/kb', async (c) => c.json({ documents: await c.get('services').data.listKbDocuments() }));
  app.get('/incidents', async (c) => c.json({ incidents: await c.get('services').data.listIncidents() }));

  return app;
}
