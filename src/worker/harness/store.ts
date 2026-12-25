import type { Approval, ApprovalStatus, EventLevel, EventType, Run, RunEvent, RunStatus } from '../../shared/types';
import type { ChatMessage } from '../llm/types';

export interface NewRun {
  id: string;
  objective: string;
  model: string;
  maxSteps: number;
  maxDurationMs: number;
}

export type RunPatch = Partial<
  Pick<
    Run,
    | 'status'
    | 'stepCount'
    | 'activeMs'
    | 'malformedCount'
    | 'promptTokens'
    | 'completionTokens'
    | 'finalAnswer'
    | 'errorCode'
    | 'errorMessage'
    | 'completedAt'
  >
>;

export interface NewEvent {
  type: EventType;
  level: EventLevel;
  summary: string;
  data?: unknown;
  durationMs?: number | null;
}

export interface NewApproval {
  runId: string;
  toolCallId: string;
  toolName: string;
  args: unknown;
}

/** Persistence for agent state and execution history. */
export interface RunStore {
  createRun(run: NewRun, initialMessages: ChatMessage[]): Promise<Run>;
  getRun(id: string): Promise<Run | null>;
  listRuns(opts: { limit: number; before?: string }): Promise<Run[]>;
  /**
   * Applies `patch` only if the run is currently in one of `expectedStatus` (optimistic concurrency).
   * Returns false when the precondition failed, e.g. the run was cancelled concurrently.
   */
  updateRun(id: string, patch: RunPatch, expectedStatus?: RunStatus[]): Promise<boolean>;

  appendMessages(runId: string, messages: ChatMessage[]): Promise<void>;
  getMessages(runId: string): Promise<ChatMessage[]>;

  appendEvent(runId: string, event: NewEvent): Promise<RunEvent>;
  listEvents(runId: string, afterSeq?: number): Promise<RunEvent[]>;

  /** Idempotent per (runId, toolCallId). */
  createApproval(input: NewApproval): Promise<Approval>;
  getApproval(id: string): Promise<Approval | null>;
  findApproval(runId: string, toolCallId: string): Promise<Approval | null>;
  listApprovals(runId: string): Promise<Approval[]>;
  /** Transitions a pending approval; returns false if it was already decided. */
  decideApproval(id: string, status: Exclude<ApprovalStatus, 'pending'>, comment: string | null): Promise<boolean>;
}
