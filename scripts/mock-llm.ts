// Minimal OpenAI-compatible LLM for offline local development and end-to-end smoke tests.
// It follows a fixed, rule-based plan so the full stack (Worker, Durable Object, D1, approval)
// can be exercised without an API key:
//
//   node scripts/mock-llm.ts            # listens on http://127.0.0.1:8788
//   wrangler dev --var LLM_BASE_URL:http://127.0.0.1:8788 --var LLM_API_KEY:mock
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_LLM_PORT ?? 8788);
const SERVICES = ['api-gateway', 'auth-service', 'session-cache', 'payments-api', 'orders-service', 'notification-service', 'search-service', 'database-primary', 'legacy-billing'];

type Msg = { role: string; content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string };

let counter = 0;
const toolCall = (name: string, args: unknown) => ({ id: `mock_${++counter}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });

function plan(messages: Msg[]) {
  const objective = messages.find((m) => m.role === 'user')?.content ?? '';
  const called = messages.flatMap((m) => m.tool_calls ?? []);
  const results = messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content ?? '{}'));
  const mentioned = SERVICES.filter((s) => objective.includes(s));

  if (called.length === 0) {
    return {
      tool_calls: [
        ...mentioned.map((s) => toolCall('get_service_status', { service_name: s })),
        toolCall('search_knowledge_base', { query: `${mentioned.join(' ')} ${objective}`.slice(0, 200) }),
      ],
    };
  }

  const outage = results.find((r) => r.ok && ['major_outage', 'partial_outage'].includes(r.result?.status));
  const wantsIncident = /incident/i.test(objective);
  if (outage && wantsIncident && !called.some((c) => c.function.name === 'create_incident')) {
    return {
      tool_calls: [
        toolCall('create_incident', {
          title: `${outage.result.service}: ${outage.result.status.replace('_', ' ')}`,
          description: `${outage.result.statusMessage} Error rate ${(outage.result.errorRate * 100).toFixed(0)}%.`,
          severity: outage.result.status === 'major_outage' ? 'critical' : 'high',
        }),
      ],
    };
  }

  const lines = results.map((r) =>
    r.ok
      ? r.result.service
        ? `- **${r.result.service}**: ${r.result.status} — ${r.result.statusMessage}`
        : r.result.incidentId
          ? `- Incident **${r.result.incidentId}** created (${r.result.severity})`
          : `- Docs: ${(r.result.results ?? []).map((d: { id: string; title: string }) => `${d.id} (${d.title})`).join(', ') || 'none'}`
      : `- Tool error \`${r.error.code}\`: ${r.error.message}`,
  );
  return { content: `**Summary** (mock LLM)\n\n${lines.join('\n')}` };
}

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
      res.writeHead(404).end();
      return;
    }
    const { messages } = JSON.parse(body) as { messages: Msg[] };
    const next = plan(messages);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: next.content ?? null, tool_calls: next.tool_calls }, finish_reason: next.tool_calls ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: body.length >> 2, completion_tokens: 50 },
      }),
    );
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Mock LLM listening on http://127.0.0.1:${PORT}`));
