import { z } from 'zod';
import { defineTool } from './registry';

export const createIncident = defineTool({
  name: 'create_incident',
  description:
    'Create an incident in the incident management system and page the owning team. Only use when a service is impacted according to the incident policy.',
  input: z
    .object({
      title: z.string().trim().min(5).max(120).describe('Service and symptom, e.g. "notification-service: all deliveries failing"'),
      description: z.string().trim().min(10).max(2000).describe('Customer impact, start time, evidence and suspected cause'),
      severity: z.enum(['low', 'medium', 'high', 'critical']),
    })
    .strict(),
  output: z.object({
    incidentId: z.string().regex(/^INC-/),
    status: z.literal('open'),
    title: z.string(),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    createdAt: z.string(),
    deduplicated: z.boolean(),
  }),
  requiresApproval: true,
  async execute(input, ctx) {
    // The idempotency key makes retries (and re-execution after a crash) safe: one tool call -> one incident.
    const { incident, created } = await ctx.data.createIncident({
      ...input,
      runId: ctx.runId,
      idempotencyKey: `${ctx.runId}:${ctx.toolCallId}`,
    });
    return {
      incidentId: incident.id,
      status: 'open' as const,
      title: incident.title,
      severity: incident.severity,
      createdAt: incident.createdAt,
      deduplicated: !created,
    };
  },
});
