// Types shared by the worker API, the web UI and the CLI.

export const RUN_STATUSES = ['running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'limit_exceeded'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const TERMINAL_STATUSES: readonly RunStatus[] = ['completed', 'failed', 'cancelled', 'limit_exceeded'];

export function isTerminal(status: RunStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export interface Run {
  id: string;
  objective: string;
  status: RunStatus;
  model: string;
  stepCount: number;
  maxSteps: number;
  maxDurationMs: number;
  activeMs: number;
  malformedCount: number;
  promptTokens: number;
  completionTokens: number;
  finalAnswer: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export type EventLevel = 'info' | 'warn' | 'error';

export type EventType =
  | 'run_started'
  | 'llm_call'
  | 'llm_error'
  | 'llm_malformed'
  | 'tool_call'
  | 'tool_attempt_failed'
  | 'tool_error'
  | 'validation_error'
  | 'guard_triggered'
  | 'approval_requested'
  | 'approval_decided'
  | 'run_completed'
  | 'run_failed'
  | 'run_cancelled'
  | 'limit_exceeded';

export interface RunEvent {
  runId: string;
  seq: number;
  type: EventType;
  level: EventLevel;
  summary: string;
  data: unknown;
  durationMs: number | null;
  createdAt: string;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface Approval {
  id: string;
  runId: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
  status: ApprovalStatus;
  comment: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface RunDetail {
  run: Run;
  events: RunEvent[];
  approvals: Approval[];
}

export interface ToolInfo {
  name: string;
  description: string;
  requiresApproval: boolean;
  timeoutMs: number;
  maxRetries: number;
  inputSchema: unknown;
}

export interface Service {
  name: string;
  displayName: string;
  status: 'operational' | 'degraded' | 'partial_outage' | 'major_outage' | 'maintenance';
  description: string;
  ownerTeam: string;
  region: string;
  latencyP95Ms: number;
  errorRate: number;
  uptime30d: number;
  dependencies: string[];
  statusMessage: string;
  simulate: 'none' | 'flaky' | 'timeout';
  updatedAt: string;
}

export interface KbDocument {
  id: string;
  title: string;
  category: string;
  tags: string[];
  content: string;
  updatedAt: string;
}

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface Incident {
  id: string;
  title: string;
  description: string;
  severity: Severity;
  status: string;
  runId: string | null;
  createdAt: string;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}
