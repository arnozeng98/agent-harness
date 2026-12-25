import { useState } from 'react';
import type { EventType, RunEvent } from '../../shared/types';
import { formatDuration, formatTime, JsonBlock } from './ui';

const ICON: Record<EventType, string> = {
  run_started: '▶',
  llm_call: '🧠',
  llm_error: '⚠',
  llm_malformed: '⚠',
  tool_call: '🔧',
  tool_attempt_failed: '↻',
  tool_error: '✖',
  validation_error: '⛔',
  guard_triggered: '🛡',
  approval_requested: '✋',
  approval_decided: '✔',
  run_completed: '🏁',
  run_failed: '✖',
  run_cancelled: '⏹',
  limit_exceeded: '⏱',
};

const LABEL: Record<EventType, string> = {
  run_started: 'Run started',
  llm_call: 'LLM call',
  llm_error: 'LLM error',
  llm_malformed: 'Malformed LLM response',
  tool_call: 'Tool call',
  tool_attempt_failed: 'Retry',
  tool_error: 'Tool error',
  validation_error: 'Validation error',
  guard_triggered: 'Loop guard',
  approval_requested: 'Approval requested',
  approval_decided: 'Approval decision',
  run_completed: 'Completed',
  run_failed: 'Failed',
  run_cancelled: 'Cancelled',
  limit_exceeded: 'Limit exceeded',
};

function EventItem({ event }: { event: RunEvent }) {
  const [open, setOpen] = useState(false);
  const hasData = event.data !== null && event.data !== undefined;
  return (
    <li className={`event event-${event.level}`}>
      <div className="event-icon" aria-hidden>
        {ICON[event.type] ?? '•'}
      </div>
      <div className="event-body">
        <button type="button" className="event-head" onClick={() => hasData && setOpen((o) => !o)} disabled={!hasData}>
          <span className="event-type">{LABEL[event.type] ?? event.type}</span>
          <span className="event-summary">{event.summary}</span>
          <span className="event-meta">
            {event.durationMs !== null && <span className="chip">{formatDuration(event.durationMs)}</span>}
            <span className="muted">
              #{event.seq} · {formatTime(event.createdAt)}
            </span>
            {hasData && <span className="chevron">{open ? '▾' : '▸'}</span>}
          </span>
        </button>
        {open && <JsonBlock value={event.data} />}
      </div>
    </li>
  );
}

export function Timeline({ events }: { events: RunEvent[] }) {
  if (events.length === 0) return <p className="muted">No events yet.</p>;
  return (
    <ol className="timeline">
      {events.map((e) => (
        <EventItem key={e.seq} event={e} />
      ))}
    </ol>
  );
}
