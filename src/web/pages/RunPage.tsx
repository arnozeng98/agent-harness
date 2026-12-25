import { useCallback, useEffect, useRef, useState } from 'react';
import { isTerminal, type RunDetail } from '../../shared/types';
import { api, ApiRequestError } from '../api';
import { ApprovalCard } from '../components/ApprovalCard';
import { Timeline } from '../components/Timeline';
import { Card, ErrorBanner, formatDateTime, formatDuration, MarkdownView, StatusBadge } from '../components/ui';
import { Link } from '../router';

const POLL_MS = 1500;

export function RunPage({ id }: { id: string }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [cancelling, setCancelling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    clearTimeout(timer.current);
    try {
      const d = await api.getRun(id);
      setDetail(d);
      setError(null);
      if (!isTerminal(d.run.status)) timer.current = setTimeout(load, POLL_MS);
    } catch (err) {
      setError(err);
      if (!(err instanceof ApiRequestError && err.status === 404)) timer.current = setTimeout(load, POLL_MS * 2);
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    load();
    return () => clearTimeout(timer.current);
  }, [load]);

  if (!detail) {
    return (
      <div className="stack-lg">
        <Link to="/">← All runs</Link>
        {error ? <ErrorBanner error={error} /> : <p className="muted">Loading run…</p>}
      </div>
    );
  }

  const { run, events, approvals } = detail;
  const pending = approvals.find((a) => a.status === 'pending');
  const cancel = async () => {
    setCancelling(true);
    try {
      await api.cancel(run.id);
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="row space-between">
        <Link to="/">← All runs</Link>
        {!isTerminal(run.status) && (
          <button className="btn btn-ghost" onClick={cancel} disabled={cancelling}>
            {cancelling ? 'Cancelling…' : 'Cancel run'}
          </button>
        )}
      </div>

      <Card
        title={<span className="objective">{run.objective}</span>}
        actions={<StatusBadge status={run.status} />}
      >
        <div className="stats">
          <Stat label="Steps" value={`${run.stepCount} / ${run.maxSteps}`} />
          <Stat label="Active time" value={`${formatDuration(run.activeMs)} / ${formatDuration(run.maxDurationMs)}`} />
          <Stat label="Tokens" value={`${run.promptTokens + run.completionTokens}`} hint={`${run.promptTokens} in · ${run.completionTokens} out`} />
          <Stat label="Malformed" value={String(run.malformedCount)} />
          <Stat label="Model" value={run.model} />
          <Stat label="Started" value={formatDateTime(run.createdAt)} />
        </div>
        <p className="muted small">Run ID: <code>{run.id}</code></p>
      </Card>

      <ErrorBanner error={error} />
      {pending && run.status === 'awaiting_approval' && <ApprovalCard approval={pending} onDecided={load} />}

      {run.finalAnswer && (
        <Card title="Final answer" className="answer-card">
          <MarkdownView>{run.finalAnswer}</MarkdownView>
        </Card>
      )}
      {run.errorCode && run.status !== 'completed' && (
        <div className={`error-banner ${run.status === 'cancelled' ? 'neutral' : ''}`}>
          <strong>{run.errorCode}</strong> — {run.errorMessage}
        </div>
      )}

      <Card title="Execution trace" actions={<span className="muted small">{events.length} events · click to expand</span>}>
        <Timeline events={events} />
        {!isTerminal(run.status) && run.status === 'running' && <p className="muted small thinking">Agent is working…</p>}
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat" title={hint}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}
