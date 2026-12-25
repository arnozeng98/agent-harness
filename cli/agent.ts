#!/usr/bin/env node
// CLI for the Agent Harness API. Requires Node >= 22.18 (native TypeScript type stripping).
//
//   npm run cli -- "Is auth-service healthy?"
//   npm run cli -- --url https://agent-harness.arnozeng.com --max-steps 4 "notification-service is down"
//
// Environment: AGENT_HARNESS_URL (default http://localhost:8787), AGENT_HARNESS_TOKEN (optional).
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: process.env.AGENT_HARNESS_URL ?? 'http://localhost:8787' },
    token: { type: 'string', default: process.env.AGENT_HARNESS_TOKEN },
    'max-steps': { type: 'string' },
    'max-duration': { type: 'string' },
    'run-id': { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help || (positionals.length === 0 && !values['run-id'])) {
  console.log(`Usage: npm run cli -- [options] "<objective>"

Options:
  --url <url>            API base URL (default: $AGENT_HARNESS_URL or http://localhost:8787)
  --token <token>        Access token if the server has ACCESS_TOKEN set
  --max-steps <n>        Override the step limit for this run
  --max-duration <sec>   Override the time budget for this run
  --run-id <id>          Attach to an existing run instead of creating one
  --json                 Print the final run detail as JSON`);
  process.exit(values.help ? 0 : 2);
}

const base = values.url!.replace(/\/$/, '');
const color = (code: number) => (s: string) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = color(2);
const red = color(31);
const green = color(32);
const yellow = color(33);
const cyan = color(36);

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (values.token) headers.authorization = `Bearer ${values.token}`;
  const res = await fetch(`${base}/api${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) throw new Error(`${res.status} ${body?.error?.code ?? ''}: ${body?.error?.message ?? res.statusText}`);
  return body as T;
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'limit_exceeded']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One shared line reader: works for interactive TTYs and for piped input (e.g. `printf 'n\nreason\n' | ...`).
let lineReader: AsyncIterator<string> | undefined;
async function ask(prompt: string): Promise<string> {
  lineReader ??= createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
  process.stdout.write(prompt);
  const next = await lineReader.next();
  if (!process.stdin.isTTY) process.stdout.write('\n');
  return next.done ? '' : next.value.trim();
}

async function main() {
  let runId = values['run-id'];
  if (!runId) {
    const { run } = await api<{ run: { id: string } }>('/runs', {
      method: 'POST',
      body: {
        objective: positionals.join(' '),
        maxSteps: values['max-steps'] ? Number(values['max-steps']) : undefined,
        maxDurationMs: values['max-duration'] ? Number(values['max-duration']) * 1000 : undefined,
      },
    });
    runId = run.id;
  }
  console.log(dim(`run ${runId}  ·  ${base}/runs/${runId}`));

  let lastSeq = 0;
  const decided = new Set<string>();
  for (;;) {
    const detail = await api<any>(`/runs/${runId}`);
    for (const e of detail.events.filter((x: any) => x.seq > lastSeq)) {
      const paint = e.level === 'error' ? red : e.level === 'warn' ? yellow : cyan;
      const duration = e.durationMs !== null ? dim(` (${e.durationMs}ms)`) : '';
      console.log(`${dim(String(e.seq).padStart(3))} ${paint(e.type.padEnd(20))} ${e.summary}${duration}`);
      lastSeq = e.seq;
    }

    const status: string = detail.run.status;
    if (status === 'awaiting_approval') {
      const pending = detail.approvals.find((a: any) => a.status === 'pending' && !decided.has(a.id));
      if (pending) {
        console.log(yellow(`\nApproval required for ${pending.toolName}:`));
        console.log(JSON.stringify(pending.args, null, 2));
        const answer = (await ask('Approve? [y/N] ')).toLowerCase();
        const comment = answer === 'y' ? '' : await ask('Reason (optional): ');
        decided.add(pending.id);
        await api(`/runs/${runId}/approvals/${pending.id}`, {
          method: 'POST',
          body: { decision: answer === 'y' ? 'approve' : 'reject', comment: comment || undefined },
        });
        continue;
      }
    }

    if (TERMINAL.has(status)) {
      const run = detail.run;
      console.log();
      if (values.json) console.log(JSON.stringify(detail, null, 2));
      else if (run.finalAnswer) console.log(run.finalAnswer);
      const paint = status === 'completed' ? green : red;
      console.log(
        `\n${paint(status.toUpperCase())}${run.errorCode ? ` ${run.errorCode}: ${run.errorMessage}` : ''}  ` +
          dim(`${run.stepCount} steps · ${run.activeMs}ms · ${run.promptTokens + run.completionTokens} tokens`),
      );
      process.exit(status === 'completed' ? 0 : 1);
    }
    await sleep(1000);
  }
}

main().catch((err) => {
  console.error(red(String(err instanceof Error ? err.message : err)));
  process.exit(1);
});
