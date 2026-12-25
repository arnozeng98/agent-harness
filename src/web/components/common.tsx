import { Badge, Code, ScrollArea, Typography, type BadgeProps } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCheck } from '@tabler/icons-react';
import Markdown from 'react-markdown';
import type { RunStatus } from '../../shared/types';
import { STATUS_META } from '../theme';

export function StatusBadge({ status, ...props }: { status: RunStatus } & BadgeProps) {
  const meta = STATUS_META[status];
  return (
    <Badge color={meta.color} variant={status === 'running' ? 'dot' : 'light'} {...props}>
      {meta.label}
    </Badge>
  );
}

export function MarkdownView({ children }: { children: string }) {
  return (
    <Typography>
      <Markdown>{children}</Markdown>
    </Typography>
  );
}

export function JsonView({ value, maxHeight = 360 }: { value: unknown; maxHeight?: number }) {
  return (
    <ScrollArea.Autosize mah={maxHeight} type="auto">
      <Code block fz="xs">
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </Code>
    </ScrollArea.Autosize>
  );
}

export function notifyError(err: unknown, title = 'Request failed') {
  notifications.show({ color: 'red', title, message: err instanceof Error ? err.message : String(err), icon: <IconAlertTriangle size={18} /> });
}

export function notifySuccess(title: string, message?: string) {
  notifications.show({ color: 'teal', title, message: message ?? '', icon: <IconCheck size={18} /> });
}
