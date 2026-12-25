import { Alert, Badge, Button, Card, DataList, Group, Text, Textarea } from '@mantine/core';
import { IconCheck, IconHandStop, IconX } from '@tabler/icons-react';
import { useState } from 'react';
import type { Approval } from '../../shared/types';
import { api } from '../api';
import { SEVERITY_COLOR } from '../theme';
import { notifyError, notifySuccess } from './common';

export function ApprovalCard({ approval, onDecided }: { approval: Approval; onDecided: () => void }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const args = approval.args as { title?: string; description?: string; severity?: string };

  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(decision);
    try {
      await api.decide(approval.runId, approval.id, decision, comment.trim() || undefined);
      notifySuccess(decision === 'approve' ? 'Approved' : 'Rejected', `${approval.toolName} will ${decision === 'approve' ? 'now run' : 'not run'}.`);
      onDecided();
    } catch (err) {
      notifyError(err, 'Could not record decision');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card style={{ borderColor: 'var(--mantine-color-yellow-5)', borderWidth: 2 }}>
      <Alert variant="light" color="yellow" icon={<IconHandStop size={20} />} title="Human approval required" mb="md">
        The agent wants to call <b>{approval.toolName}</b>. Nothing is executed until you decide.
      </Alert>
      <DataList withDivider labelWidth={110}>
        <DataList.Item>
          <DataList.ItemLabel>Title</DataList.ItemLabel>
          <DataList.ItemValue>{args.title}</DataList.ItemValue>
        </DataList.Item>
        <DataList.Item>
          <DataList.ItemLabel>Severity</DataList.ItemLabel>
          <DataList.ItemValue>
            <Badge color={SEVERITY_COLOR[args.severity ?? ''] ?? 'gray'}>{args.severity}</Badge>
          </DataList.ItemValue>
        </DataList.Item>
        <DataList.Item>
          <DataList.ItemLabel>Description</DataList.ItemLabel>
          <DataList.ItemValue>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {args.description}
            </Text>
          </DataList.ItemValue>
        </DataList.Item>
      </DataList>
      <Textarea
        mt="md"
        label="Comment (optional)"
        description="Shared with the agent, e.g. why you rejected the action"
        autosize
        minRows={2}
        maxLength={500}
        value={comment}
        onChange={(e) => setComment(e.currentTarget.value)}
      />
      <Group mt="md" justify="flex-end">
        <Button variant="default" leftSection={<IconX size={16} />} loading={busy === 'reject'} disabled={busy !== null} onClick={() => decide('reject')}>
          Reject
        </Button>
        <Button color="teal" leftSection={<IconCheck size={16} />} loading={busy === 'approve'} disabled={busy !== null} onClick={() => decide('approve')}>
          Approve & create incident
        </Button>
      </Group>
    </Card>
  );
}
