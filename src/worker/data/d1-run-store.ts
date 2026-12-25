import type { Approval, Run, RunEvent, RunStatus } from '../../shared/types';
import type { ChatMessage } from '../llm/types';
import type { NewApproval, NewEvent, NewRun, RunPatch, RunStore } from '../harness/store';

interface RunRow {
  id: string;
  objective: string;
  status: RunStatus;
  model: string;
  step_count: number;
  max_steps: number;
  max_duration_ms: number;
  active_ms: number;
  malformed_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  final_answer: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface MessageRow {
  role: ChatMessage['role'];
  content: string | null;
  tool_calls_json: string | null;
  tool_call_id: string | null;
  reasoning_content: string | null;
}

interface EventRow {
  run_id: string;
  seq: number;
  type: RunEvent['type'];
  level: RunEvent['level'];
  summary: string;
  data_json: string | null;
  duration_ms: number | null;
  created_at: string;
}

interface ApprovalRow {
  id: string;
  run_id: string;
  tool_call_id: string;
  tool_name: string;
  args_json: string;
  status: Approval['status'];
  comment: string | null;
  created_at: string;
  decided_at: string | null;
}

const RUN_COLUMNS: Record<keyof RunPatch, string> = {
  status: 'status',
  stepCount: 'step_count',
  activeMs: 'active_ms',
  malformedCount: 'malformed_count',
  promptTokens: 'prompt_tokens',
  completionTokens: 'completion_tokens',
  finalAnswer: 'final_answer',
  errorCode: 'error_code',
  errorMessage: 'error_message',
  completedAt: 'completed_at',
};

const toRun = (r: RunRow): Run => ({
  id: r.id,
  objective: r.objective,
  status: r.status,
  model: r.model,
  stepCount: r.step_count,
  maxSteps: r.max_steps,
  maxDurationMs: r.max_duration_ms,
  activeMs: r.active_ms,
  malformedCount: r.malformed_count,
  promptTokens: r.prompt_tokens,
  completionTokens: r.completion_tokens,
  finalAnswer: r.final_answer,
  errorCode: r.error_code,
  errorMessage: r.error_message,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  completedAt: r.completed_at,
});

const toEvent = (r: EventRow): RunEvent => ({
  runId: r.run_id,
  seq: r.seq,
  type: r.type,
  level: r.level,
  summary: r.summary,
  data: r.data_json ? JSON.parse(r.data_json) : null,
  durationMs: r.duration_ms,
  createdAt: r.created_at,
});

const toApproval = (r: ApprovalRow): Approval => ({
  id: r.id,
  runId: r.run_id,
  toolCallId: r.tool_call_id,
  toolName: r.tool_name,
  args: JSON.parse(r.args_json),
  status: r.status,
  comment: r.comment,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
});

function toMessage(r: MessageRow): ChatMessage {
  switch (r.role) {
    case 'assistant':
      return {
        role: 'assistant',
        content: r.content,
        toolCalls: r.tool_calls_json ? JSON.parse(r.tool_calls_json) : undefined,
        reasoningContent: r.reasoning_content,
      };
    case 'tool':
      return { role: 'tool', toolCallId: r.tool_call_id ?? '', content: r.content ?? '' };
    default:
      return { role: r.role, content: r.content ?? '' };
  }
}

const now = () => new Date().toISOString();

export class D1RunStore implements RunStore {
  constructor(private readonly db: D1Database) {}

  private insertMessage(runId: string, m: ChatMessage): D1PreparedStatement {
    const toolCalls = m.role === 'assistant' && m.toolCalls?.length ? JSON.stringify(m.toolCalls) : null;
    const toolCallId = m.role === 'tool' ? m.toolCallId : null;
    const reasoning = m.role === 'assistant' ? (m.reasoningContent ?? null) : null;
    return this.db
      .prepare(
        `INSERT INTO messages (run_id, seq, role, content, tool_calls_json, tool_call_id, reasoning_content, created_at)
         SELECT ?1, COALESCE(MAX(seq), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM messages WHERE run_id = ?1`,
      )
      .bind(runId, m.role, m.content, toolCalls, toolCallId, reasoning, now());
  }

  async createRun(run: NewRun, initialMessages: ChatMessage[]): Promise<Run> {
    const ts = now();
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO runs (id, objective, status, model, max_steps, max_duration_ms, created_at, updated_at)
           VALUES (?, ?, 'running', ?, ?, ?, ?, ?)`,
        )
        .bind(run.id, run.objective, run.model, run.maxSteps, run.maxDurationMs, ts, ts),
      ...initialMessages.map((m) => this.insertMessage(run.id, m)),
    ]);
    return (await this.getRun(run.id))!;
  }

  async getRun(id: string): Promise<Run | null> {
    const row = await this.db.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first<RunRow>();
    return row ? toRun(row) : null;
  }

  async listRuns({ limit, before }: { limit: number; before?: string }): Promise<Run[]> {
    const stmt = before
      ? this.db.prepare('SELECT * FROM runs WHERE created_at < ? ORDER BY created_at DESC LIMIT ?').bind(before, limit)
      : this.db.prepare('SELECT * FROM runs ORDER BY created_at DESC LIMIT ?').bind(limit);
    const { results } = await stmt.all<RunRow>();
    return results.map(toRun);
  }

  async updateRun(id: string, patch: RunPatch, expectedStatus?: RunStatus[]): Promise<boolean> {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined) as Array<[keyof RunPatch, unknown]>;
    const sets = [...entries.map(([k]) => `${RUN_COLUMNS[k]} = ?`), 'updated_at = ?'];
    const params: unknown[] = [...entries.map(([, v]) => v), now(), id];
    let sql = `UPDATE runs SET ${sets.join(', ')} WHERE id = ?`;
    if (expectedStatus?.length) {
      sql += ` AND status IN (${expectedStatus.map(() => '?').join(', ')})`;
      params.push(...expectedStatus);
    }
    const result = await this.db.prepare(sql).bind(...params).run();
    return result.meta.changes > 0;
  }

  async appendMessages(runId: string, messages: ChatMessage[]): Promise<void> {
    if (messages.length === 0) return;
    await this.db.batch(messages.map((m) => this.insertMessage(runId, m)));
  }

  async getMessages(runId: string): Promise<ChatMessage[]> {
    const { results } = await this.db.prepare('SELECT * FROM messages WHERE run_id = ? ORDER BY seq').bind(runId).all<MessageRow>();
    return results.map(toMessage);
  }

  async appendEvent(runId: string, e: NewEvent): Promise<RunEvent> {
    const row = await this.db
      .prepare(
        `INSERT INTO events (run_id, seq, type, level, summary, data_json, duration_ms, created_at)
         SELECT ?1, COALESCE(MAX(seq), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM events WHERE run_id = ?1
         RETURNING *`,
      )
      .bind(runId, e.type, e.level, e.summary, e.data === undefined ? null : JSON.stringify(e.data), e.durationMs ?? null, now())
      .first<EventRow>();
    return toEvent(row!);
  }

  async listEvents(runId: string, afterSeq = 0): Promise<RunEvent[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM events WHERE run_id = ? AND seq > ? ORDER BY seq')
      .bind(runId, afterSeq)
      .all<EventRow>();
    return results.map(toEvent);
  }

  async createApproval(input: NewApproval): Promise<Approval> {
    await this.db
      .prepare(
        `INSERT INTO approvals (id, run_id, tool_call_id, tool_name, args_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?) ON CONFLICT (run_id, tool_call_id) DO NOTHING`,
      )
      .bind(crypto.randomUUID(), input.runId, input.toolCallId, input.toolName, JSON.stringify(input.args), now())
      .run();
    return (await this.findApproval(input.runId, input.toolCallId))!;
  }

  async getApproval(id: string): Promise<Approval | null> {
    const row = await this.db.prepare('SELECT * FROM approvals WHERE id = ?').bind(id).first<ApprovalRow>();
    return row ? toApproval(row) : null;
  }

  async findApproval(runId: string, toolCallId: string): Promise<Approval | null> {
    const row = await this.db
      .prepare('SELECT * FROM approvals WHERE run_id = ? AND tool_call_id = ?')
      .bind(runId, toolCallId)
      .first<ApprovalRow>();
    return row ? toApproval(row) : null;
  }

  async listApprovals(runId: string): Promise<Approval[]> {
    const { results } = await this.db.prepare('SELECT * FROM approvals WHERE run_id = ? ORDER BY created_at').bind(runId).all<ApprovalRow>();
    return results.map(toApproval);
  }

  async decideApproval(id: string, status: 'approved' | 'rejected', comment: string | null): Promise<boolean> {
    const result = await this.db
      .prepare(`UPDATE approvals SET status = ?, comment = ?, decided_at = ? WHERE id = ? AND status = 'pending'`)
      .bind(status, comment, now(), id)
      .run();
    return result.meta.changes > 0;
  }
}
