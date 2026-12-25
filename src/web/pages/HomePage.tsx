import {
  Badge,
  Button,
  Card,
  EmptyState,
  Group,
  NumberInput,
  Skeleton,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertOctagon,
  IconClockPause,
  IconGauge,
  IconPlayerPlay,
  IconRefresh,
  IconSearch,
  IconStack2,
  type Icon,
} from '@tabler/icons-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { Run } from '../../shared/types';
import { api, type ConfigInfo } from '../api';
import { notifyError, StatusBadge } from '../components/common';
import { formatNumber, relativeTime } from '../format';
import { navigate } from '../router';

const EXAMPLES: Array<{ label: string; hint: string; icon: Icon; objective: string; maxSteps?: number }> = [
  {
    label: 'Diagnose slow logins',
    hint: 'Success path: status checks + runbook lookup',
    icon: IconGauge,
    objective: 'Users report that logging in is very slow. Check auth-service and its dependencies and tell me what to do according to our runbooks.',
  },
  {
    label: 'Outage → incident',
    hint: 'Pauses for human approval before create_incident',
    icon: IconAlertOctagon,
    objective: 'notification-service seems to be down. Investigate, and open an incident with the right severity if our policy requires it.',
  },
  {
    label: 'Flaky tool',
    hint: 'payments-api status fails once, then succeeds on retry',
    icon: IconRefresh,
    objective: 'What is the current status of payments-api? Is any action needed?',
  },
  {
    label: 'Hanging tool',
    hint: 'legacy-billing status times out on every attempt',
    icon: IconClockPause,
    objective: 'Check whether legacy-billing is healthy and what we should do if its status cannot be retrieved.',
  },
  {
    label: 'Step limit',
    hint: 'Runs with max 1 step: the guard stops the run and a partial answer is written',
    icon: IconStack2,
    objective: 'Give me a full health report of every service in the platform with the relevant runbook for each.',
    maxSteps: 1,
  },
];

function NewRunForm({ config }: { config: ConfigInfo | null }) {
  const [objective, setObjective] = useState('');
  const [maxSteps, setMaxSteps] = useState<number | string>('');
  const [maxDuration, setMaxDuration] = useState<number | string>('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { run } = await api.createRun({
        objective: objective.trim(),
        maxSteps: typeof maxSteps === 'number' ? maxSteps : undefined,
        maxDurationMs: typeof maxDuration === 'number' ? maxDuration * 1000 : undefined,
      });
      navigate(`/runs/${run.id}`);
    } catch (err) {
      notifyError(err, 'Could not start run');
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={submit}>
        <Stack gap="md">
          <div>
            <Title order={3}>What should the agent do?</Title>
            <Text size="sm" c="dimmed">
              The agent can search runbooks, check service health and — with your approval — open incidents.
            </Text>
          </div>
          <Textarea
            placeholder="e.g. Users report slow logins. Investigate and tell me what to do."
            autosize
            minRows={3}
            maxRows={8}
            maxLength={2000}
            value={objective}
            onChange={(e) => setObjective(e.currentTarget.value)}
          />
          <Group gap="xs">
            <Text size="xs" c="dimmed" fw={500}>
              Try a scenario:
            </Text>
            {EXAMPLES.map((ex) => (
              <Tooltip key={ex.label} label={ex.hint} withArrow>
                <Button
                  size="compact-sm"
                  variant="light"
                  color="gray"
                  leftSection={<ex.icon size={14} />}
                  onClick={() => {
                    setObjective(ex.objective);
                    setMaxSteps(ex.maxSteps ?? '');
                  }}
                >
                  {ex.label}
                </Button>
              </Tooltip>
            ))}
          </Group>
          <Group align="flex-end" justify="space-between">
            <Group align="flex-end">
              <NumberInput
                label="Max steps"
                w={130}
                min={1}
                max={config?.limits.maxSteps}
                placeholder={config ? String(config.defaults.maxSteps) : ''}
                value={maxSteps}
                onChange={setMaxSteps}
              />
              <NumberInput
                label="Time budget (s)"
                w={150}
                min={1}
                max={config ? config.limits.maxDurationMs / 1000 : undefined}
                placeholder={config ? String(config.defaults.maxDurationMs / 1000) : ''}
                value={maxDuration}
                onChange={setMaxDuration}
              />
            </Group>
            <Button type="submit" size="md" leftSection={<IconPlayerPlay size={18} />} loading={busy} disabled={objective.trim().length < 3}>
              Run agent
            </Button>
          </Group>
        </Stack>
      </form>
    </Card>
  );
}

function RunTable() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [, setTick] = useState(0);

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
          setTick((t) => t + 1);
        })
        .catch((e) => active && notifyError(e, 'Could not load runs'));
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
    <Card padding={0}>
      <Group justify="space-between" p="lg" pb="sm">
        <Title order={4}>Recent runs</Title>
        {runs && <Badge variant="default">{runs.length} shown</Badge>}
      </Group>
      {runs === null ? (
        <Stack p="lg" pt={0}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} h={28} />
          ))}
        </Stack>
      ) : runs.length === 0 ? (
        <EmptyState p="xl" icon={<IconSearch size={22} />} title="No runs yet" description="Start one above or pick a scenario." />
      ) : (
        <Table.ScrollContainer minWidth={640}>
          <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="lg">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={160}>Status</Table.Th>
                <Table.Th>Objective</Table.Th>
                <Table.Th w={80} ta="right">
                  Steps
                </Table.Th>
                <Table.Th w={100} ta="right">
                  Tokens
                </Table.Th>
                <Table.Th w={120} ta="right">
                  Started
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {runs.map((run) => (
                <Table.Tr key={run.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/runs/${run.id}`)}>
                  <Table.Td>
                    <StatusBadge status={run.status} />
                  </Table.Td>
                  <Table.Td>
                    <UnstyledButton component="a" href={`/runs/${run.id}`} onClick={(e) => e.preventDefault()}>
                      <Text size="sm" lineClamp={1}>
                        {run.objective}
                      </Text>
                    </UnstyledButton>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="sm">
                      {run.stepCount}/{run.maxSteps}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="sm">{formatNumber(run.promptTokens + run.completionTokens)}</Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="sm" c="dimmed">
                      {relativeTime(run.createdAt)}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {cursor && (
        <Group justify="center" p="md">
          <Button variant="subtle" onClick={loadMore}>
            Load more
          </Button>
        </Group>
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
    <Stack gap="lg">
      <NewRunForm config={config} />
      <RunTable />
    </Stack>
  );
}
