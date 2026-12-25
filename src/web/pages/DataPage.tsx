import { Accordion, Badge, Card, EmptyState, Group, Skeleton, Stack, Table, Tabs, Text, Title, Anchor } from '@mantine/core';
import { IconAlertOctagon, IconBook, IconServer, IconTool } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import type { Incident, KbDocument, Service, ToolInfo } from '../../shared/types';
import { api } from '../api';
import { JsonView, notifyError } from '../components/common';
import { formatDateTime } from '../format';
import { navigate } from '../router';
import { SERVICE_STATUS_COLOR, SEVERITY_COLOR } from '../theme';

export function DataPage() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [incidents, setIncidents] = useState<Incident[] | null>(null);
  const [docs, setDocs] = useState<KbDocument[] | null>(null);
  const [tools, setTools] = useState<ToolInfo[] | null>(null);

  useEffect(() => {
    Promise.all([api.services(), api.incidents(), api.kb(), api.tools()])
      .then(([s, i, k, t]) => {
        setServices(s.services);
        setIncidents(i.incidents);
        setDocs(k.documents);
        setTools(t.tools);
      })
      .catch((e) => notifyError(e, 'Could not load data'));
  }, []);

  const loading = <Skeleton h={200} />;

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>Tools & mock systems</Title>
        <Text c="dimmed" size="sm">
          The three tools the agent can call and the mock external systems behind them (stored in D1).
        </Text>
      </div>
      <Card>
        <Tabs defaultValue="tools" keepMounted={false}>
          <Tabs.List mb="md">
            <Tabs.Tab value="tools" leftSection={<IconTool size={16} />}>
              Tools
            </Tabs.Tab>
            <Tabs.Tab value="services" leftSection={<IconServer size={16} />}>
              Services
            </Tabs.Tab>
            <Tabs.Tab value="incidents" leftSection={<IconAlertOctagon size={16} />} rightSection={incidents ? <Badge size="xs" variant="filled" circle>{incidents.length}</Badge> : null}>
              Incidents
            </Tabs.Tab>
            <Tabs.Tab value="kb" leftSection={<IconBook size={16} />}>
              Knowledge base
            </Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="tools">
            {!tools ? loading : (
              <Accordion variant="separated">
                {tools.map((t) => (
                  <Accordion.Item key={t.name} value={t.name}>
                    <Accordion.Control>
                      <Group gap="sm">
                        <Text ff="monospace" fw={600} size="sm">
                          {t.name}
                        </Text>
                        {t.requiresApproval && <Badge color="yellow">Requires approval</Badge>}
                        <Badge variant="default">timeout {t.timeoutMs} ms</Badge>
                        <Badge variant="default">{t.maxRetries} retries</Badge>
                      </Group>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Text size="sm" mb="sm">
                        {t.description}
                      </Text>
                      <JsonView value={t.inputSchema} />
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            )}
          </Tabs.Panel>

          <Tabs.Panel value="services">
            {!services ? loading : (
              <Table.ScrollContainer minWidth={820}>
                <Table striped highlightOnHover verticalSpacing="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Service</Table.Th>
                      <Table.Th>Status</Table.Th>
                      <Table.Th ta="right">p95</Table.Th>
                      <Table.Th ta="right">Error rate</Table.Th>
                      <Table.Th>Owner</Table.Th>
                      <Table.Th>Fault injection</Table.Th>
                      <Table.Th>Message</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {services.map((s) => (
                      <Table.Tr key={s.name}>
                        <Table.Td>
                          <Text ff="monospace" size="sm">
                            {s.name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Badge color={SERVICE_STATUS_COLOR[s.status]}>{s.status.replace('_', ' ')}</Badge>
                        </Table.Td>
                        <Table.Td ta="right">{s.latencyP95Ms} ms</Table.Td>
                        <Table.Td ta="right">{(s.errorRate * 100).toFixed(1)}%</Table.Td>
                        <Table.Td>{s.ownerTeam}</Table.Td>
                        <Table.Td>{s.simulate === 'none' ? <Text c="dimmed">–</Text> : <Badge color="grape">{s.simulate}</Badge>}</Table.Td>
                        <Table.Td>
                          <Text size="xs" lineClamp={2}>
                            {s.statusMessage}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Tabs.Panel>

          <Tabs.Panel value="incidents">
            {!incidents ? loading : incidents.length === 0 ? (
              <EmptyState icon={<IconAlertOctagon size={22} />} title="No incidents" description="Incidents appear here after an approved create_incident call." />
            ) : (
              <Table.ScrollContainer minWidth={700}>
                <Table striped highlightOnHover verticalSpacing="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>ID</Table.Th>
                      <Table.Th>Severity</Table.Th>
                      <Table.Th>Title</Table.Th>
                      <Table.Th>Created</Table.Th>
                      <Table.Th>Run</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {incidents.map((i) => (
                      <Table.Tr key={i.id}>
                        <Table.Td>
                          <Text ff="monospace" size="sm">
                            {i.id}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Badge color={SEVERITY_COLOR[i.severity]}>{i.severity}</Badge>
                        </Table.Td>
                        <Table.Td title={i.description}>{i.title}</Table.Td>
                        <Table.Td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(i.createdAt)}</Table.Td>
                        <Table.Td>
                          {i.runId ? (
                            <Anchor size="sm" onClick={() => navigate(`/runs/${i.runId}`)}>
                              View run
                            </Anchor>
                          ) : (
                            '–'
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Tabs.Panel>

          <Tabs.Panel value="kb">
            {!docs ? loading : (
              <Accordion variant="separated">
                {docs.map((d) => (
                  <Accordion.Item key={d.id} value={d.id}>
                    <Accordion.Control>
                      <Group gap="sm">
                        <Badge variant="default" ff="monospace">
                          {d.id}
                        </Badge>
                        <Text size="sm" fw={500}>
                          {d.title}
                        </Text>
                        <Badge color={d.category === 'policy' ? 'violet' : 'blue'}>{d.category}</Badge>
                      </Group>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                        {d.content}
                      </Text>
                      <Group gap={4} mt="sm">
                        {d.tags.map((t) => (
                          <Badge key={t} size="xs" variant="outline" color="gray">
                            {t}
                          </Badge>
                        ))}
                      </Group>
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            )}
          </Tabs.Panel>
        </Tabs>
      </Card>
    </Stack>
  );
}
