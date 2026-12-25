import type { Approval, Incident, KbDocument, Run, RunDetail, Service, ToolInfo } from '../shared/types';

const TOKEN_KEY = 'agent-harness-token';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setToken(token: string) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
    body: init.json === undefined ? init.body : JSON.stringify(init.json),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    throw new ApiRequestError(res.status, body?.error?.code ?? 'HTTP_ERROR', body?.error?.message ?? `HTTP ${res.status}`, body?.error?.details);
  }
  return body as T;
}

export interface HealthInfo {
  ok: boolean;
  model: string;
  llmConfigured: boolean;
  authEnabled: boolean;
}

export interface ConfigInfo {
  model: string;
  defaults: { maxSteps: number; maxDurationMs: number };
  limits: { maxSteps: number; maxDurationMs: number };
}

export const api = {
  health: () => request<HealthInfo>('/health'),
  config: () => request<ConfigInfo>('/config'),
  tools: () => request<{ tools: ToolInfo[] }>('/tools'),
  listRuns: (before?: string) => request<{ runs: Run[]; nextCursor: string | null }>(`/runs?limit=20${before ? `&before=${encodeURIComponent(before)}` : ''}`),
  getRun: (id: string) => request<RunDetail>(`/runs/${id}`),
  createRun: (input: { objective: string; maxSteps?: number; maxDurationMs?: number }) =>
    request<{ run: Run }>('/runs', { method: 'POST', json: input }),
  decide: (runId: string, approvalId: string, decision: 'approve' | 'reject', comment?: string) =>
    request<{ approval: Approval }>(`/runs/${runId}/approvals/${approvalId}`, { method: 'POST', json: { decision, comment } }),
  cancel: (runId: string) => request<{ run: Run }>(`/runs/${runId}/cancel`, { method: 'POST' }),
  services: () => request<{ services: Service[] }>('/services'),
  kb: () => request<{ documents: KbDocument[] }>('/kb'),
  incidents: () => request<{ incidents: Incident[] }>('/incidents'),
};
