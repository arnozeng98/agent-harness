import { useEffect, useState } from 'react';
import type { Incident, KbDocument, Service, ToolInfo } from '../../shared/types';
import { api } from '../api';
import { Card, ErrorBanner, formatDateTime, JsonBlock, ServiceStatusBadge } from '../components/ui';
import { Link } from '../router';

export function DataPage() {
  const [services, setServices] = useState<Service[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [docs, setDocs] = useState<KbDocument[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    Promise.all([api.services(), api.incidents(), api.kb(), api.tools()])
      .then(([s, i, k, t]) => {
        setServices(s.services);
        setIncidents(i.incidents);
        setDocs(k.documents);
        setTools(t.tools);
      })
      .catch(setError);
  }, []);

  return (
    <div className="stack-lg">
      <ErrorBanner error={error} />
      <Card title="Tools">
        <div className="tool-grid">
          {tools.map((t) => (
            <details key={t.name} className="tool">
              <summary>
                <code>{t.name}</code>
                {t.requiresApproval && <span className="badge badge-awaiting_approval">needs approval</span>}
                <span className="muted small">
                  timeout {t.timeoutMs}ms · {t.maxRetries} retries
                </span>
              </summary>
              <p className="small">{t.description}</p>
              <JsonBlock value={t.inputSchema} />
            </details>
          ))}
        </div>
      </Card>

      <Card title="Services (get_service_status)">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Service</th>
                <th>Status</th>
                <th>p95</th>
                <th>Error rate</th>
                <th>Owner</th>
                <th>Simulated fault</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.name}>
                  <td>
                    <code>{s.name}</code>
                  </td>
                  <td>
                    <ServiceStatusBadge status={s.status} />
                  </td>
                  <td>{s.latencyP95Ms}ms</td>
                  <td>{(s.errorRate * 100).toFixed(1)}%</td>
                  <td>{s.ownerTeam}</td>
                  <td>{s.simulate === 'none' ? <span className="muted">–</span> : <span className="chip">{s.simulate}</span>}</td>
                  <td className="small">{s.statusMessage}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Incidents (create_incident)">
        {incidents.length === 0 ? (
          <p className="muted">No incidents yet. They appear here after an approved create_incident call.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Severity</th>
                  <th>Title</th>
                  <th>Created</th>
                  <th>Run</th>
                </tr>
              </thead>
              <tbody>
                {incidents.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <code>{i.id}</code>
                    </td>
                    <td>
                      <span className={`badge sev-${i.severity}`}>{i.severity}</span>
                    </td>
                    <td title={i.description}>{i.title}</td>
                    <td className="nowrap">{formatDateTime(i.createdAt)}</td>
                    <td>{i.runId ? <Link to={`/runs/${i.runId}`}>view</Link> : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Knowledge base (search_knowledge_base)">
        <div className="stack">
          {docs.map((d) => (
            <details key={d.id} className="doc">
              <summary>
                <code>{d.id}</code> {d.title} <span className="muted small">· {d.category}</span>
              </summary>
              <p className="pre-wrap small">{d.content}</p>
              <p className="muted small">tags: {d.tags.join(', ')}</p>
            </details>
          ))}
        </div>
      </Card>
    </div>
  );
}
