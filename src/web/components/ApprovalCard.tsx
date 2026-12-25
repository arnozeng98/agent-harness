import { useState } from 'react';
import type { Approval } from '../../shared/types';
import { api } from '../api';
import { ErrorBanner } from './ui';

export function ApprovalCard({ approval, onDecided }: { approval: Approval; onDecided: () => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const args = approval.args as { title?: string; description?: string; severity?: string };

  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision);
    setError(null);
    try {
      await api.decide(approval.runId, approval.id, decision, comment.trim() || undefined);
      onDecided();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card approval-card">
      <header className="card-header">
        <h2>✋ Approval required</h2>
        <span className="muted">
          The agent wants to call <code>{approval.toolName}</code>
        </span>
      </header>
      <dl className="approval-args">
        <dt>Title</dt>
        <dd>{args.title}</dd>
        <dt>Severity</dt>
        <dd>
          <span className={`badge sev-${args.severity}`}>{args.severity}</span>
        </dd>
        <dt>Description</dt>
        <dd className="pre-wrap">{args.description}</dd>
      </dl>
      <textarea
        className="input"
        rows={2}
        placeholder="Optional comment (shared with the agent, e.g. why you rejected)"
        value={comment}
        maxLength={500}
        onChange={(e) => setComment(e.target.value)}
      />
      <ErrorBanner error={error} />
      <div className="row gap">
        <button className="btn btn-primary" disabled={busy !== null} onClick={() => decide('approve')}>
          {busy === 'approve' ? 'Approving…' : 'Approve & create incident'}
        </button>
        <button className="btn btn-danger" disabled={busy !== null} onClick={() => decide('reject')}>
          {busy === 'reject' ? 'Rejecting…' : 'Reject'}
        </button>
      </div>
    </section>
  );
}
