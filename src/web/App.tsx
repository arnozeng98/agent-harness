import {
  ActionIcon,
  Anchor,
  AppShell,
  Badge,
  Button,
  Container,
  Group,
  PasswordInput,
  Text,
  ThemeIcon,
  Tooltip,
  useComputedColorScheme,
  useMantineColorScheme,
  Alert,
} from '@mantine/core';
import { IconBrandGithub, IconDatabase, IconListDetails, IconLock, IconMoon, IconRobot, IconSun } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { api, getToken, setToken, type HealthInfo } from './api';
import { DataPage } from './pages/DataPage';
import { HomePage } from './pages/HomePage';
import { RunPage } from './pages/RunPage';
import { navigate, usePath } from './router';

function TokenPrompt() {
  const [value, setValue] = useState(getToken());
  return (
    <Alert color="yellow" icon={<IconLock size={18} />} title="Access token required" mb="lg">
      <Group align="flex-end">
        <PasswordInput value={value} onChange={(e) => setValue(e.currentTarget.value)} placeholder="Access token" style={{ flex: 1, maxWidth: 360 }} />
        <Button
          onClick={() => {
            setToken(value.trim());
            window.location.reload();
          }}
        >
          Save
        </Button>
      </Group>
    </Alert>
  );
}

export function App() {
  const path = usePath();
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  const runMatch = path.match(/^\/runs\/([\w-]+)\/?$/);
  const onData = path.startsWith('/data');
  const page = runMatch ? <RunPage id={runMatch[1]!} /> : onData ? <DataPage /> : <HomePage />;

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <AppShell.Header>
        <Container size="lg" h="100%">
          <Group h="100%" justify="space-between" wrap="nowrap">
            <Group gap="lg" wrap="nowrap">
              <Anchor href="/" underline="never" c="inherit" onClick={(e) => (e.preventDefault(), navigate('/'))}>
                <Group gap="xs" wrap="nowrap">
                  <ThemeIcon size="lg" radius="md" variant="gradient" gradient={{ from: 'indigo', to: 'cyan', deg: 135 }}>
                    <IconRobot size={20} />
                  </ThemeIcon>
                  <div>
                    <Text fw={700} lh={1.1} style={{ whiteSpace: 'nowrap' }}>
                      Agent Harness
                    </Text>
                    <Text size="xs" c="dimmed" lh={1.1} visibleFrom="sm">
                      Operations assistant
                    </Text>
                  </div>
                </Group>
              </Anchor>
              <Group gap={4} wrap="nowrap">
                <Button size="xs" variant={!onData ? 'light' : 'subtle'} color={!onData ? 'indigo' : 'gray'} leftSection={<IconListDetails size={16} />} onClick={() => navigate('/')}>
                  Runs
                </Button>
                <Button size="xs" variant={onData ? 'light' : 'subtle'} color={onData ? 'indigo' : 'gray'} leftSection={<IconDatabase size={16} />} onClick={() => navigate('/data')}>
                  Tools & data
                </Button>
              </Group>
            </Group>
            <Group gap="xs" wrap="nowrap">
              {health && (
                <Tooltip label={health.llmConfigured ? 'LLM configured' : 'LLM_API_KEY is missing'}>
                  <Badge variant="dot" color={health.llmConfigured ? 'teal' : 'red'} visibleFrom="sm" tt="none">
                    {health.model}
                  </Badge>
                </Tooltip>
              )}
              <Tooltip label={scheme === 'dark' ? 'Light mode' : 'Dark mode'}>
                <ActionIcon variant="default" size="lg" aria-label="Toggle color scheme" onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
                  {scheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
                </ActionIcon>
              </Tooltip>
              <ActionIcon component="a" href="https://github.com/arnozeng98/agent-harness" target="_blank" variant="default" size="lg" aria-label="GitHub">
                <IconBrandGithub size={18} />
              </ActionIcon>
            </Group>
          </Group>
        </Container>
      </AppShell.Header>
      <AppShell.Main>
        <Container size="lg" py="md">
          {health?.authEnabled && !getToken() && <TokenPrompt />}
          {page}
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
