import { z } from 'zod';
import { ToolExecutionError, TransientToolError } from '../harness/errors';
import { defineTool } from './registry';

const SERVICE_STATUSES = ['operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance'] as const;

export const getServiceStatus = defineTool({
  name: 'get_service_status',
  description:
    'Get the current health of an internal service: status, p95 latency, error rate, 30-day uptime, owner team and dependencies. Use the service slug, e.g. "auth-service".',
  input: z
    .object({
      service_name: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .regex(/^[a-z0-9-]+$/, 'must be a lowercase service slug such as "auth-service"'),
    })
    .strict(),
  output: z.object({
    service: z.string(),
    displayName: z.string(),
    status: z.enum(SERVICE_STATUSES),
    statusMessage: z.string(),
    latencyP95Ms: z.number().nonnegative(),
    errorRate: z.number().min(0).max(1),
    uptime30d: z.number().min(0).max(100),
    ownerTeam: z.string(),
    dependencies: z.array(z.string()),
    checkedAt: z.string(),
  }),
  requiresApproval: false,
  async execute({ service_name }, ctx) {
    const service = await ctx.data.getService(service_name);
    if (!service) {
      const known = (await ctx.data.listServices()).map((s) => s.name);
      throw new ToolExecutionError('SERVICE_NOT_FOUND', `Unknown service "${service_name}". Known services: ${known.join(', ')}`);
    }

    // Fault injection so retries and timeouts can be observed against the mock status API.
    if (service.simulate === 'flaky' && ctx.attempt === 1) {
      throw new TransientToolError('Status API returned HTTP 503 (cold start)');
    }
    if (service.simulate === 'timeout') {
      await new Promise<never>((_, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason)));
    }

    return {
      service: service.name,
      displayName: service.displayName,
      status: service.status,
      statusMessage: service.statusMessage,
      latencyP95Ms: service.latencyP95Ms,
      errorRate: service.errorRate,
      uptime30d: service.uptime30d,
      ownerTeam: service.ownerTeam,
      dependencies: service.dependencies,
      checkedAt: new Date().toISOString(),
    };
  },
});
