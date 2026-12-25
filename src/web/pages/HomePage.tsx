import { useEffect, useState, type FormEvent } from 'react';
import type { Run } from '../../shared/types';
import { api, type ConfigInfo } from '../api';
import { Card, ErrorBanner, relativeTime, StatusBadge } from '../components/ui';
import { Link, navigate } from '../router';

const EXAMPLES: Array<{ label: string; objective: string; maxSteps?: number }> = [
  {
    label: 'Diagnose slow logins',
    objective: 'Users report that logging in is very slow. Check auth-service and its dependencies and tell me what to do according to our runbooks.',
  },
  {
    label: 'Outage → incident (approval)',
    objective: 'notification-service seems to be down. Investigate, and open an incident with the right severity if our policy requires it.',
  },
  {
    label: 'Flaky tool (retry)',
    objective: 'What is the current status of payments-api? Is any action needed?',
  },
  {
    label: 'Hanging tool (timeout)',
    objective: 'Check whether legacy-billing is healthy and what we should do if its status cannot be retrieved.',
  },
  {
    label: 'Step limit',
    objective: 'Give me a full health report of every service in the platform with the relevant runbook for each.',
    maxSteps: 2,
  },
];

function NewRunForm({ config }: { config: ConfigInfo | null }) {
  const [objective, setObjective] = useState('');
  const [maxSteps, setMaxSteps] = useState<string>('');
  const [maxDuration, setMaxDuration] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { run } = await api.createRun({
        objective: objective.trim(),
        maxSteps: maxSteps ? Number(maxSteps) : undefined,
        maxDurationMs: maxDuration ? Number(maxDuration) * 1000 : undefined,
      });
      navigate(`/runs/${run.id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Card title="New objective">
      <form onSubmit={submit} className="stack">
        <textarea
          className="input"
          rows={4}
          placeholder="Describe what the operations assistant should do…"
          value={objective}
          onChange={(e) => setObjective(e.target.value)}
          maxLength={2000}
          required
          minLength={3}
        />
        <div className="examples">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              type="button"
              className="chip-btn"
              onClick={() => {
                setObjective(ex.objective);
                setMaxSteps(ex.maxSteps ? String(ex.maxSteps) : '');
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
        <div className="row gap wrap align-end">
          <label className="field">
            <span>Max steps</span>
            <input
              className="input"
              type="number"
              min={1}
              max={config?.limits.maxSteps}
              placeholder={String(config?.defaults.maxSteps ?? '')}
              value={maxSteps}
              onChange={(e) => setMaxSteps(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Time budget (s)</span>
            <input
              className="input"
              type="number"
              min={1}
              max={config ? config.limits.maxDurationMs / 1000 : undefined}
              placeholder={config ? String(config.defaults.maxDurationMs / 1000) : ''}
              value={maxDuration}
              onChange={(e) => setMaxDuration(e.target.value)}
            />
          </label>
          <div className="grow" />
          <button className="btn btn-primary" type="submit" disabled={busy || objective.trim().length < 3}>
            {busy ? 'Starting…' : 'Run agent'}
          </button>
        </div>
        <ErrorBanner error={error} />
      </form>
    </Card>
  );
}

function RunList() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .listRuns()
        .then((r) => {
          if (!active) return;
          setRuns((prev) => {
            // Refresh the first page but keep any older pages loaded via "Load more".
            const ids = new Set(r.runs.map((x) => x.id));
            const oldest = r.runs.at(-1)?.createdAt ?? '';
            return [...r.runs, ...(prev ?? []).filter((p) => !ids.has(p.id) && p.createdAt < oldest)];
          });
          setCursor((c) => c ?? r.nextCursor);
        })
        .catch((e) => active && setError(e));
    load();
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const loadMore = async () => {
    if (!cursor) return;
    const r = await api.listRuns(cursor);
    setRuns((prev) => [...(prev ?? []), ...r.runs]);
    setCursor(r.nextCursor);
  };

  return (
    <Card title="Recent runs">
      <ErrorBanner error={error} />
      {runs === null && !error && <p className="muted">Loading…</p>}
      {runs?.length === 0 && <p className="muted">No runs yet. Start one above.</p>}
      {runs && runs.length > 0 && (
        <ul className="run-list">
          {runs.map((run) => (
            <li key={run.id}>
              <Link to={`/runs/${run.id}`} className="run-row">
                <StatusBadge status={run.status} />
                <span className="run-objective">{run.objective}</span>
                <span className="muted nowrap">
                  {run.stepCount} steps · {relativeTime(run.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {cursor && (
        <button className="btn btn-ghost" onClick={loadMore}>
          Load more
        </button>
      )}
    </Card>
  );
}

export function HomePage() {
  const [config, setConfig] = useState<ConfigInfo | null>(null);
  useEffect(() => {
    api.config().then(setConfig).catch(() => {});
  }, []);
  return (
    <div className="stack-lg">
      <NewRunForm config={config} />
      <RunList />
    </div>
  );
}
