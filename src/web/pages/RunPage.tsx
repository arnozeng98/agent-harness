import { Alert, Anchor, Button, Card, Code, CopyButton, Group, Paper, SimpleGrid, Skeleton, Stack, Text, Title, Tooltip, ActionIcon } from '@mantine/core';
import { IconAlertTriangle, IconArrowLeft, IconBan, IconCheck, IconClockExclamation, IconCopy, IconFileText, IconPlayerStop } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isTerminal, type Run, type RunDetail } from '../../shared/types';
import { api, ApiRequestError } from '../api';
import { ApprovalCard } from '../components/ApprovalCard';
import { MarkdownView, notifyError, StatusBadge } from '../components/common';
import { EventTimeline } from '../components/EventTimeline';
import { formatDateTime, formatDuration, formatNumber } from '../format';
import { navigate } from '../router';

const POLL_MS = 1500;

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
        {label}
      </Text>
      <Text fw={650} size="lg" truncate title={hint}>
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Paper>
  );
}

function OutcomeAlert({ run }: { run: Run }) {
  if (run.status === 'limit_exceeded') {
    return (
      <Alert color="orange" icon={<IconClockExclamation size={20} />} title="Execution limit reached — safety guard stopped the run">
        <Text size="sm">
          <Code>{run.errorCode}</Code> {run.errorMessage}.{' '}
          {run.finalAnswer
            ? 'The agent wrote a best-effort partial answer from the evidence it had gathered (below).'
            : 'No partial answer could be produced.'}{' '}
          Raise <b>Max steps</b> or the <b>time budget</b> to let it finish.
        </Text>
      </Alert>
    );
  }
  if (run.status === 'failed') {
    return (
      <Alert color="red" icon={<IconAlertTriangle size={20} />} title="Run failed">
        <Code>{run.errorCode}</Code> {run.errorMessage}
      </Alert>
    );
  }
  if (run.status === 'cancelled') {
    return (
      <Alert color="gray" icon={<IconBan size={20} />} title="Run cancelled">
        {run.errorMessage}
      </Alert>
    );
  }
  return null;
}

export function RunPage({ id }: { id: string }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    clearTimeout(timer.current);
    try {
      const d = await api.getRun(id);
      setDetail(d);
      if (!isTerminal(d.run.status)) timer.current = setTimeout(load, POLL_MS);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404) setNotFound(true);
      else timer.current = setTimeout(load, POLL_MS * 2);
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setNotFound(false);
    load();
    return () => clearTimeout(timer.current);
  }, [load]);

  const back = (
    <Anchor component="button" onClick={() => navigate('/')} size="sm">
      <Group gap={4}>
        <IconArrowLeft size={16} /> All runs
      </Group>
    </Anchor>
  );

  if (notFound) {
    return (
      <Stack>
        {back}
        <Alert color="red" title="Run not found">
          No run with id <Code>{id}</Code>.
        </Alert>
      </Stack>
    );
  }
  if (!detail) {
    return (
      <Stack>
        {back}
        <Skeleton h={160} radius="md" />
        <Skeleton h={320} radius="md" />
      </Stack>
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
      notifyError(err, 'Could not cancel');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        {back}
        {!isTerminal(run.status) && (
          <Button variant="default" color="red" size="xs" leftSection={<IconPlayerStop size={16} />} loading={cancelling} onClick={cancel}>
            Cancel run
          </Button>
        )}
      </Group>

      <Card>
        <Group justify="space-between" align="flex-start" wrap="nowrap" mb="md">
          <Title order={3} fw={650} style={{ lineHeight: 1.35 }}>
            {run.objective}
          </Title>
          <StatusBadge status={run.status} size="lg" style={{ flexShrink: 0 }} />
        </Group>
        <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="sm">
          <StatTile label="Steps" value={`${run.stepCount} / ${run.maxSteps}`} />
          <StatTile label="Active time" value={formatDuration(run.activeMs)} hint={`of ${formatDuration(run.maxDurationMs)}`} />
          <StatTile label="Tokens" value={formatNumber(run.promptTokens + run.completionTokens)} hint={`${formatNumber(run.promptTokens)} in · ${formatNumber(run.completionTokens)} out`} />
          <StatTile label="Malformed" value={String(run.malformedCount)} />
          <StatTile label="Model" value={run.model} />
          <StatTile label="Started" value={formatDateTime(run.createdAt)} />
        </SimpleGrid>
        <Group gap={6} mt="md">
          <Text size="xs" c="dimmed">
            Run ID
          </Text>
          <Code fz="xs">{run.id}</Code>
          <CopyButton value={run.id}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? 'Copied' : 'Copy'}>
                <ActionIcon size="sm" variant="subtle" color={copied ? 'teal' : 'gray'} onClick={copy}>
                  {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
        </Group>
      </Card>

      {pending && run.status === 'awaiting_approval' && <ApprovalCard approval={pending} onDecided={load} />}
      <OutcomeAlert run={run} />

      {run.finalAnswer && (
        <Card style={{ borderLeft: `4px solid var(--mantine-color-${run.status === 'completed' ? 'teal' : 'orange'}-6)` }}>
          <Group gap="xs" mb="sm">
            <IconFileText size={18} />
            <Title order={4}>{run.status === 'completed' ? 'Final answer' : 'Partial answer'}</Title>
          </Group>
          <MarkdownView>{run.finalAnswer}</MarkdownView>
        </Card>
      )}

      <Card>
        <Group justify="space-between" mb="lg">
          <Title order={4}>Execution trace</Title>
          <Text size="xs" c="dimmed">
            {events.length} events · click an event for details
          </Text>
        </Group>
        <EventTimeline events={events} live={run.status === 'running'} />
      </Card>
    </Stack>
  );
}
