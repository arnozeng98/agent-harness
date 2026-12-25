import { Badge, Collapse, Group, Text, ThemeIcon, Timeline, UnstyledButton } from '@mantine/core';
import {
  IconAlertTriangle,
  IconBan,
  IconBrain,
  IconCircleCheck,
  IconClockExclamation,
  IconFlag,
  IconHandStop,
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
  IconShieldExclamation,
  IconThumbUp,
  IconTool,
  IconX,
  type Icon,
} from '@tabler/icons-react';
import { useState } from 'react';
import type { EventType, RunEvent } from '../../shared/types';
import { formatDuration, formatTime } from '../format';
import { LEVEL_COLOR } from '../theme';
import { JsonView } from './common';

const META: Record<EventType, { label: string; icon: Icon }> = {
  run_started: { label: 'Run started', icon: IconPlayerPlay },
  llm_call: { label: 'LLM call', icon: IconBrain },
  llm_error: { label: 'LLM error', icon: IconAlertTriangle },
  llm_malformed: { label: 'Malformed LLM output', icon: IconAlertTriangle },
  tool_call: { label: 'Tool call', icon: IconTool },
  tool_attempt_failed: { label: 'Retry', icon: IconRefresh },
  tool_error: { label: 'Tool error', icon: IconX },
  validation_error: { label: 'Validation error', icon: IconBan },
  guard_triggered: { label: 'Loop guard', icon: IconShieldExclamation },
  approval_requested: { label: 'Approval requested', icon: IconHandStop },
  approval_decided: { label: 'Approval decision', icon: IconThumbUp },
  run_completed: { label: 'Completed', icon: IconCircleCheck },
  run_failed: { label: 'Failed', icon: IconX },
  run_cancelled: { label: 'Cancelled', icon: IconPlayerStop },
  limit_exceeded: { label: 'Limit reached', icon: IconClockExclamation },
};

function EventItemBody({ event }: { event: RunEvent }) {
  const [open, setOpen] = useState(false);
  const hasData = event.data !== null && event.data !== undefined;
  return (
    <>
      <UnstyledButton onClick={() => hasData && setOpen((o) => !o)} style={{ cursor: hasData ? 'pointer' : 'default', width: '100%' }}>
        <Text size="sm">{event.summary}</Text>
        <Group gap="xs" mt={4}>
          <Text size="xs" c="dimmed">
            #{event.seq} · {formatTime(event.createdAt)}
          </Text>
          {event.durationMs !== null && (
            <Badge size="xs" variant="default">
              {formatDuration(event.durationMs)}
            </Badge>
          )}
          {hasData && (
            <Text size="xs" c="indigo">
              {open ? 'Hide details' : 'Show details'}
            </Text>
          )}
        </Group>
      </UnstyledButton>
      {hasData && (
        <Collapse expanded={open}>
          <div style={{ marginTop: 8 }}>
            <JsonView value={event.data} />
          </div>
        </Collapse>
      )}
    </>
  );
}

export function EventTimeline({ events, live }: { events: RunEvent[]; live: boolean }) {
  return (
    <Timeline bulletSize={28} lineWidth={2} active={events.length - 1}>
      {events.map((e) => {
        const meta = META[e.type] ?? { label: e.type, icon: IconFlag };
        const color = LEVEL_COLOR[e.level];
        return (
          <Timeline.Item
            key={e.seq}
            color={color}
            bullet={
              <ThemeIcon size={28} radius="xl" color={color} variant={e.level === 'info' ? 'light' : 'filled'}>
                <meta.icon size={15} />
              </ThemeIcon>
            }
            title={
              <Text fw={600} size="sm" c={e.level === 'info' ? undefined : color}>
                {meta.label}
              </Text>
            }
          >
            <EventItemBody event={e} />
          </Timeline.Item>
        );
      })}
      {live && (
        <Timeline.Item bullet={<ThemeIcon size={28} radius="xl" variant="default"><IconBrain size={15} /></ThemeIcon>} title={<Text size="sm" c="dimmed">Agent is working…</Text>} lineVariant="dashed" />
      )}
    </Timeline>
  );
}
