import { createTheme, type MantineColor } from '@mantine/core';
import type { EventLevel, RunStatus } from '../shared/types';

export const theme = createTheme({
  primaryColor: 'indigo',
  defaultRadius: 'md',
  fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fontFamilyMonospace: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  headings: { fontWeight: '650' },
  components: {
    Card: { defaultProps: { withBorder: true, shadow: 'xs', padding: 'lg' } },
    Badge: { defaultProps: { variant: 'light' } },
  },
});

export const STATUS_META: Record<RunStatus, { label: string; color: MantineColor }> = {
  running: { label: 'Running', color: 'blue' },
  awaiting_approval: { label: 'Awaiting approval', color: 'yellow' },
  completed: { label: 'Completed', color: 'teal' },
  failed: { label: 'Failed', color: 'red' },
  cancelled: { label: 'Cancelled', color: 'gray' },
  limit_exceeded: { label: 'Limit reached', color: 'orange' },
};

export const LEVEL_COLOR: Record<EventLevel, MantineColor> = { info: 'indigo', warn: 'yellow', error: 'red' };

export const SERVICE_STATUS_COLOR: Record<string, MantineColor> = {
  operational: 'teal',
  degraded: 'yellow',
  partial_outage: 'orange',
  major_outage: 'red',
  maintenance: 'blue',
};

export const SEVERITY_COLOR: Record<string, MantineColor> = { low: 'gray', medium: 'yellow', high: 'orange', critical: 'red' };
