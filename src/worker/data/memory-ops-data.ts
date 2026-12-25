import type { Incident, KbDocument, Service } from '../../shared/types';
import { newIncidentId, type NewIncident, type OpsData } from './ops-data';

/** In-memory OpsData used by unit tests (seeded from the same data/*.json mock dataset). */
export class MemoryOpsData implements OpsData {
  readonly incidents: Array<Incident & { idempotencyKey: string }> = [];

  constructor(
    private readonly services: Service[],
    private readonly docs: KbDocument[],
  ) {}

  async listServices() {
    return [...this.services];
  }

  async getService(name: string) {
    return this.services.find((s) => s.name === name) ?? null;
  }

  async listKbDocuments() {
    return [...this.docs];
  }

  async createIncident(input: NewIncident) {
    const existing = this.incidents.find((i) => i.idempotencyKey === input.idempotencyKey);
    if (existing) return { incident: strip(existing), created: false };
    const incident = {
      id: newIncidentId(),
      title: input.title,
      description: input.description,
      severity: input.severity,
      status: 'open',
      runId: input.runId,
      createdAt: new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
    };
    this.incidents.push(incident);
    return { incident: strip(incident), created: true };
  }

  async listIncidents(limit = 50) {
    return this.incidents.slice(-limit).reverse().map(strip);
  }
}

function strip({ idempotencyKey: _, ...incident }: Incident & { idempotencyKey: string }): Incident {
  return incident;
}
