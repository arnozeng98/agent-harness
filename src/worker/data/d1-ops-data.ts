import type { Incident, KbDocument, Service } from '../../shared/types';
import { newIncidentId, type NewIncident, type OpsData } from './ops-data';

interface ServiceRow {
  name: string;
  display_name: string;
  status: Service['status'];
  description: string;
  owner_team: string;
  region: string;
  latency_p95_ms: number;
  error_rate: number;
  uptime_30d: number;
  dependencies: string;
  status_message: string;
  simulate: Service['simulate'];
  updated_at: string;
}

interface KbRow {
  id: string;
  title: string;
  category: string;
  tags: string;
  content: string;
  updated_at: string;
}

interface IncidentRow {
  id: string;
  title: string;
  description: string;
  severity: Incident['severity'];
  status: string;
  run_id: string | null;
  created_at: string;
}

const toService = (r: ServiceRow): Service => ({
  name: r.name,
  displayName: r.display_name,
  status: r.status,
  description: r.description,
  ownerTeam: r.owner_team,
  region: r.region,
  latencyP95Ms: r.latency_p95_ms,
  errorRate: r.error_rate,
  uptime30d: r.uptime_30d,
  dependencies: JSON.parse(r.dependencies) as string[],
  statusMessage: r.status_message,
  simulate: r.simulate,
  updatedAt: r.updated_at,
});

const toIncident = (r: IncidentRow): Incident => ({
  id: r.id,
  title: r.title,
  description: r.description,
  severity: r.severity,
  status: r.status,
  runId: r.run_id,
  createdAt: r.created_at,
});

export class D1OpsData implements OpsData {
  constructor(private readonly db: D1Database) {}

  async listServices(): Promise<Service[]> {
    const { results } = await this.db.prepare('SELECT * FROM services ORDER BY name').all<ServiceRow>();
    return results.map(toService);
  }

  async getService(name: string): Promise<Service | null> {
    const row = await this.db.prepare('SELECT * FROM services WHERE name = ?').bind(name).first<ServiceRow>();
    return row ? toService(row) : null;
  }

  async listKbDocuments(): Promise<KbDocument[]> {
    const { results } = await this.db.prepare('SELECT * FROM kb_documents ORDER BY id').all<KbRow>();
    return results.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      tags: JSON.parse(r.tags) as string[],
      content: r.content,
      updatedAt: r.updated_at,
    }));
  }

  async createIncident(input: NewIncident): Promise<{ incident: Incident; created: boolean }> {
    const result = await this.db
      .prepare(
        `INSERT INTO incidents (id, title, description, severity, status, run_id, idempotency_key, created_at)
         VALUES (?, ?, ?, ?, 'open', ?, ?, ?) ON CONFLICT (idempotency_key) DO NOTHING`,
      )
      .bind(newIncidentId(), input.title, input.description, input.severity, input.runId, input.idempotencyKey, new Date().toISOString())
      .run();
    const row = await this.db.prepare('SELECT * FROM incidents WHERE idempotency_key = ?').bind(input.idempotencyKey).first<IncidentRow>();
    if (!row) throw new Error('Incident insert succeeded but row not found');
    return { incident: toIncident(row), created: result.meta.changes > 0 };
  }

  async listIncidents(limit = 50): Promise<Incident[]> {
    const { results } = await this.db.prepare('SELECT * FROM incidents ORDER BY created_at DESC LIMIT ?').bind(limit).all<IncidentRow>();
    return results.map(toIncident);
  }
}
