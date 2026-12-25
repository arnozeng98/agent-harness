import type { Approval, Run, RunEvent, RunStatus } from '../../shared/types';
import type { ChatMessage } from '../llm/types';
import type { NewApproval, NewEvent, NewRun, RunPatch, RunStore } from '../harness/store';

/** In-memory RunStore with the same semantics as D1RunStore; used by unit tests. */
export class MemoryRunStore implements RunStore {
  readonly runs = new Map<string, Run>();
  readonly messages = new Map<string, ChatMessage[]>();
  readonly events = new Map<string, RunEvent[]>();
  readonly approvals = new Map<string, Approval>();

  async createRun(input: NewRun, initialMessages: ChatMessage[]): Promise<Run> {
    const ts = new Date().toISOString();
    const run: Run = {
      ...input,
      status: 'running',
      stepCount: 0,
      activeMs: 0,
      malformedCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      finalAnswer: null,
      errorCode: null,
      errorMessage: null,
      createdAt: ts,
      updatedAt: ts,
      completedAt: null,
    };
    this.runs.set(run.id, run);
    this.messages.set(run.id, structuredClone(initialMessages));
    this.events.set(run.id, []);
    return { ...run };
  }

  async getRun(id: string) {
    const run = this.runs.get(id);
    return run ? { ...run } : null;
  }

  async listRuns({ limit, before }: { limit: number; before?: string }) {
    return [...this.runs.values()]
      .filter((r) => !before || r.createdAt < before)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async updateRun(id: string, patch: RunPatch, expectedStatus?: RunStatus[]) {
    const run = this.runs.get(id);
    if (!run || (expectedStatus?.length && !expectedStatus.includes(run.status))) return false;
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    this.runs.set(id, { ...run, ...defined, updatedAt: new Date().toISOString() });
    return true;
  }

  async appendMessages(runId: string, messages: ChatMessage[]) {
    this.messages.get(runId)!.push(...structuredClone(messages));
  }

  async getMessages(runId: string) {
    return structuredClone(this.messages.get(runId) ?? []);
  }

  async appendEvent(runId: string, e: NewEvent) {
    const list = this.events.get(runId)!;
    const event: RunEvent = {
      runId,
      seq: list.length + 1,
      type: e.type,
      level: e.level,
      summary: e.summary,
      data: e.data === undefined ? null : structuredClone(e.data),
      durationMs: e.durationMs ?? null,
      createdAt: new Date().toISOString(),
    };
    list.push(event);
    return event;
  }

  async listEvents(runId: string, afterSeq = 0) {
    return (this.events.get(runId) ?? []).filter((e) => e.seq > afterSeq);
  }

  async createApproval(input: NewApproval) {
    const existing = await this.findApproval(input.runId, input.toolCallId);
    if (existing) return existing;
    const approval: Approval = {
      id: crypto.randomUUID(),
      ...input,
      status: 'pending',
      comment: null,
      createdAt: new Date().toISOString(),
      decidedAt: null,
    };
    this.approvals.set(approval.id, approval);
    return { ...approval };
  }

  async getApproval(id: string) {
    const a = this.approvals.get(id);
    return a ? { ...a } : null;
  }

  async findApproval(runId: string, toolCallId: string) {
    const a = [...this.approvals.values()].find((x) => x.runId === runId && x.toolCallId === toolCallId);
    return a ? { ...a } : null;
  }

  async listApprovals(runId: string) {
    return [...this.approvals.values()].filter((a) => a.runId === runId);
  }

  async decideApproval(id: string, status: 'approved' | 'rejected', comment: string | null) {
    const a = this.approvals.get(id);
    if (!a || a.status !== 'pending') return false;
    this.approvals.set(id, { ...a, status, comment, decidedAt: new Date().toISOString() });
    return true;
  }
}
