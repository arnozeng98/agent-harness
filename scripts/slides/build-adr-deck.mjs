// Builds docs/adr/agent-harness-adr.pptx from the ADRs and the exported diagrams (docs/images/*.png).
//
//   npm run diagrams   # refresh diagram images first (uses the title-less docs/images/slides/*.png)
//   node scripts/slides/build-adr-deck.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PptxGenJS from 'pptxgenjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const img = (name) => join(root, 'docs/images/slides', `${name}.png`);

function pngSize(file) {
  const b = readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// ------------------------------------------------------------------ theme
// ST Engineering corporate palette and typeface (CSS tokens from stengg.com:
// --ste-blue, --ste-red, --ste-new-blue, --ste-light-blue, --ste-ocean, Inter).
const T = {
  navy: '062760',
  red: 'E63C4F',
  blue: '2787EA',
  lightBlue: '23B9DB',
  ocean: '00A9CE',
  text: '374151',
  muted: '6B7280',
  line: 'E5E7EB',
  bg: 'FFFFFF',
  soft: 'F5FBFD',
  zebra: 'F3F4F6',
  font: 'Inter',
};
const W = 13.333;
const H = 7.5;
const FOOT = 0.42;

const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE';
pptx.author = 'Agent Harness';
pptx.company = 'arnozeng98/agent-harness';
pptx.title = 'Agent Harness — Architecture Decision Records';
pptx.theme = { headFontFace: T.font, bodyFontFace: T.font };

pptx.defineSlideMaster({
  title: 'CONTENT',
  background: { color: T.bg },
  objects: [
    { rect: { x: 0, y: H - FOOT, w: W, h: FOOT, fill: { color: T.navy } } },
    { rect: { x: 0, y: H - FOOT, w: 1.2, h: 0.05, fill: { color: T.red } } },
    { text: { text: 'Agent Harness  |  Architecture Decision Records', options: { x: 0.5, y: H - FOOT + 0.06, w: 8, h: FOOT - 0.06, fontFace: T.font, fontSize: 9, color: 'FFFFFF', valign: 'middle' } } },
  ],
  slideNumber: { x: W - 1.0, y: H - FOOT + 0.1, w: 0.5, h: 0.26, fontFace: T.font, fontSize: 9, color: 'FFFFFF', align: 'right' },
});

function header(slide, kicker, title) {
  if (kicker) slide.addText(kicker.toUpperCase(), { x: 0.5, y: 0.3, w: W - 1, h: 0.3, fontFace: T.font, fontSize: 11, bold: true, color: T.red, charSpacing: 1.5 });
  slide.addText(title, { x: 0.5, y: kicker ? 0.58 : 0.35, w: W - 1, h: 0.6, fontFace: T.font, fontSize: 26, bold: true, color: T.navy });
  slide.addShape(pptx.ShapeType.rect, { x: 0.5, y: 1.2, w: 0.7, h: 0.05, fill: { color: T.red }, line: { color: T.red, width: 0 } });
}
function bullets(items) {
  return items.flatMap((t, i) => {
    const [strong, rest] = Array.isArray(t) ? t : [null, t];
    const sign = strong === '+' || strong === '−';
    const runs = [];
    if (strong) runs.push({ text: sign ? `${strong}  ` : `${strong} `, options: { bold: true, color: sign ? (strong === '+' ? T.blue : T.red) : T.navy } });
    runs.push({ text: rest, options: { color: T.text, breakLine: i < items.length - 1 } });
    runs[0].options = { ...runs[0].options, bullet: sign ? false : { code: '25AA' }, paraSpaceAfter: 6 };
    return runs;
  });
}

function card(slide, { x, y, w, h, title, color = T.navy, items, fontSize = 15, fill = 'FFFFFF' }) {
  slide.addShape(pptx.ShapeType.rect, { x, y, w, h, fill: { color: fill }, line: { color: T.line, width: 0.75 } });
  slide.addShape(pptx.ShapeType.rect, { x, y, w: 0.07, h, fill: { color }, line: { color, width: 0 } });
  slide.addText(title.toUpperCase(), { x: x + 0.22, y: y + 0.1, w: w - 0.35, h: 0.32, fontFace: T.font, fontSize: 10.5, bold: true, color, charSpacing: 1 });
  slide.addText(bullets(items), { x: x + 0.2, y: y + 0.45, w: w - 0.35, h: h - 0.55, fontFace: T.font, fontSize, valign: 'top' });
}

function picture(slide, name, box) {
  const { w: pw, h: ph } = pngSize(img(name));
  const scale = Math.min(box.w / pw, box.h / ph);
  const w = pw * scale;
  const h = ph * scale;
  slide.addImage({ path: img(name), x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h });
}

// ------------------------------------------------------------------ 1. title
{
  const s = pptx.addSlide();
  s.background = { color: T.navy };
  // Angled light-blue / ocean bands on the right, echoing the corporate hero visuals.
  const band = (x, w, color, transparency) =>
    s.addShape(pptx.ShapeType.parallelogram, { x, y: 0, w, h: H, fill: { color, transparency }, line: { color, width: 0, transparency: 100 }, adjustPoint: 0.35 });
  band(8.6, 3.6, T.blue, 55);
  band(10.2, 3.6, T.ocean, 45);
  band(11.6, 3.0, T.lightBlue, 30);
  s.addShape(pptx.ShapeType.rect, { x: 0.9, y: 1.55, w: 0.9, h: 0.07, fill: { color: T.red }, line: { color: T.red, width: 0 } });
  s.addText('ARCHITECTURE DECISION RECORDS', { x: 0.9, y: 1.75, w: 8, h: 0.4, fontFace: T.font, fontSize: 14, bold: true, color: T.lightBlue, charSpacing: 3 });
  s.addText('Agent Harness', { x: 0.9, y: 2.2, w: 8, h: 1.0, fontFace: T.font, fontSize: 54, bold: true, color: 'FFFFFF' });
  s.addText('An LLM–tool execution harness for an operations assistant — persisted state machine, validated tools, human approval, execution limits and full traces on Cloudflare Workers, Durable Objects and D1.', {
    x: 0.9,
    y: 3.3,
    w: 7.6,
    h: 1.3,
    fontFace: T.font,
    fontSize: 16,
    color: 'D6E4F5',
  });
  s.addText(
    [
      { text: 'Live   ', options: { bold: true, color: T.lightBlue } },
      { text: 'agent-harness.arnozeng.com', options: { color: 'FFFFFF', hyperlink: { url: 'https://agent-harness.arnozeng.com' }, breakLine: true } },
      { text: 'Code  ', options: { bold: true, color: T.lightBlue } },
      { text: 'github.com/arnozeng98/agent-harness', options: { color: 'FFFFFF', hyperlink: { url: 'https://github.com/arnozeng98/agent-harness' } } },
    ],
    { x: 0.9, y: 5.0, w: 7.6, h: 0.75, fontFace: T.font, fontSize: 14, paraSpaceAfter: 4 },
  );
  s.addText('12 ADRs  |  December 2026', { x: 0.9, y: 5.85, w: 7.6, h: 0.35, fontFace: T.font, fontSize: 12, color: '9FB3CE' });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: H - 0.1, w: W, h: 0.1, fill: { color: T.red }, line: { color: T.red, width: 0 } });
}

// ------------------------------------------------------------------ 2. problem & drivers
{
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, 'Context', 'What the harness must do — and what drives the decisions');
  card(s, {
    x: 0.5,
    y: 1.45,
    w: 6.0,
    h: 5.3,
    title: 'Requirements (PRD)',
    fontSize: 15,
    items: [
      ['Objective in:', 'accept a user objective through an API or CLI'],
      ['Loop:', 'LLM ↔ tool execution until a final answer'],
      ['Tools:', 'search_knowledge_base · get_service_status · create_incident'],
      ['Validation:', 'tool inputs and outputs'],
      ['State:', 'agent state and execution history'],
      ['Failures:', 'tool errors, timeouts, retries, malformed LLM output'],
      ['Limits:', 'prevent infinite loops (steps / time)'],
      ['Safety:', 'human approval before create_incident'],
      ['Observability:', 'logs or traces per execution, plus tests'],
    ],
  });
  card(s, {
    x: 6.83,
    y: 1.45,
    w: 6.0,
    h: 5.3,
    title: 'Decision drivers',
    color: T.red,
    items: [
      ['Durability —', 'runs outlive the browser tab and can wait hours for a human'],
      ['Single writer —', 'no two steps of one run may interleave'],
      ['Safety by construction —', 'side effects are impossible without a recorded decision'],
      ['Bounded cost —', 'every failure mode has a budget'],
      ['Inspectability —', 'every decision is an ordered, queryable event'],
      ['Testability —', 'failure paths reproducible without network or API key'],
      ['Real deployment —', 'public URL, custom domain, near-zero ops'],
    ],
  });
}

// ------------------------------------------------------------------ 3. architecture
{
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, 'Architecture', 'System overview');
  picture(s, 'architecture', { x: 0.3, y: 1.35, w: W - 0.6, h: H - FOOT - 1.45 });
}

// ------------------------------------------------------------------ 4. ADR index
const ADRS = [
  ['0001', 'Record architecture decisions', 'Process'],
  ['0002', 'Cloudflare Workers + D1 as the platform', 'Platform'],
  ['0003', 'One Durable Object per run, driven by alarms', 'Execution'],
  ['0004', 'Agent loop as a persisted, step-wise state machine', 'Execution'],
  ['0005', 'Human approval as a paused run state', 'Safety'],
  ['0006', 'Provider-agnostic OpenAI-compatible LLM adapter', 'Integration'],
  ['0007', 'Zod schemas as the single source of truth for tool contracts', 'Validation'],
  ['0008', 'Return recoverable errors to the LLM, with budgets', 'Reliability'],
  ['0009', 'Harness-owned tool-call IDs and idempotency keys', 'Safety'],
  ['0010', 'Polling instead of streaming for run progress', 'UX'],
  ['0011', 'Deterministic testing with a scripted LLM and real D1', 'Quality'],
  ['0012', 'Graceful wrap-up when an execution limit is reached', 'Reliability'],
];
{
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, 'Index', 'Decisions at a glance');
  const head = ['ADR', 'Decision', 'Area', 'Status'].map((t) => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: T.navy } } }));
  const rows = ADRS.map(([n, t, area], i) => {
    const fill = { color: i % 2 ? T.zebra : 'FFFFFF' };
    return [
      { text: n, options: { bold: true, color: T.red, fill } },
      { text: t, options: { fill } },
      { text: area, options: { color: T.muted, fill } },
      { text: 'Accepted', options: { color: T.blue, bold: true, fill } },
    ];
  });
  s.addTable([head, ...rows], {
    x: 0.5,
    y: 1.4,
    w: W - 1,
    colW: [1.0, 8.2, 1.9, 1.23],
    fontFace: T.font,
    fontSize: 13,
    color: T.text,
    border: { type: 'solid', color: T.line, pt: 0.5 },
    rowH: 0.39,
    valign: 'middle',
    margin: [0.04, 0.1, 0.04, 0.1],
  });
}

// ------------------------------------------------------------------ ADR slides
const ADR_SLIDES = [
  {
    n: '0001',
    title: 'Record architecture decisions',
    context: ['Non-obvious choices (execution model, persistence, approval semantics, error policy) need a durable "why".', 'A single report mixes rationale with description and goes stale.'],
    decision: ['Numbered, immutable ADRs in docs/adr/ — Context · Decision · Consequences · Alternatives.', 'Change a decision by superseding it with a new ADR.', 'The TSD describes what the system is; ADRs explain why.'],
    plus: ['Rationale is versioned and reviewed with the code', 'New contributors get the trade-offs, not just the result'],
    minus: ['Small process overhead per significant change'],
    alternatives: ['Wiki pages — drift from the code', 'Design doc only — loses decision history'],
  },
  {
    n: '0002',
    title: 'Cloudflare Workers + D1 as the platform',
    context: ['Need a real public system: API, UI, persistent state, custom domain.', 'One-person team: no servers or containers to operate; cheap; fast to deploy.'],
    decision: ['One Worker serves the React SPA (static assets) and the Hono REST API.', 'D1 (SQLite) for relational state; Durable Objects for background execution.', 'Custom domain agent-harness.arnozeng.com.'],
    plus: ['Single deploy, single origin (no CORS), automatic TLS', 'SQL CHECK / UNIQUE / conditional UPDATE underpin safety'],
    minus: ['Workers CPU limits; vendor lock-in at the edges (core stays portable)'],
    alternatives: ['Pages + Functions — DO bindings simpler on Workers', 'Node + Postgres on a VM — ops and cost', 'Lambda + SQS — more moving parts'],
  },
  {
    n: '0003',
    title: 'One Durable Object per run, driven by alarms',
    context: ['A run takes seconds to minutes and may wait hours for approval.', 'Request-bound loops die with the client; waitUntil is capped (~30 s).', 'Steps of one run must never interleave.'],
    decision: ['RunExecutor DO per run (idFromName(runId)); schedule() sets an alarm.', 'alarm() executes exactly one harness.step(); re-arms on continue.', 'Throw ⇒ platform retry with backoff; after 3 ⇒ EXECUTOR_ERROR.'],
    plus: ['Execution decoupled from clients', 'Single-threaded per run ⇒ no concurrent steps', 'Free crash recovery; /resume as manual fallback'],
    minus: ['Small scheduling latency per step'],
    alternatives: ['SSE in-request — dies with the tab', 'Workflows waitForEvent — hides the loop under evaluation', 'Queues — no per-run serialization'],
    image: 'state-machine',
  },
  {
    n: '0004',
    title: 'Agent loop as a persisted, step-wise state machine',
    context: ['An in-memory while-loop cannot pause, survive restarts or be inspected.', 'The loop must be testable without Cloudflare or a real LLM.'],
    decision: ['step(runId) does ONE unit of work: run the pending tool batch, or make one LLM call.', 'Messages, trace events, approvals and counters live in a RunStore.', 'Core depends only on interfaces: RunStore · LLMProvider · ToolRegistry · OpsData · Logger.'],
    plus: ['Pausing is free; crash-safe at tool-call granularity', 'Conditional status updates: cancel always wins', 'Counters written atomically with every status change'],
    minus: ['Each step reloads messages (fine for ≤ 20 steps)'],
    alternatives: ['While-loop + snapshots — drift', 'Agent frameworks — hide the design being evaluated'],
    image: 'step-flow',
  },
  {
    n: '0005',
    title: 'Human approval as a paused run state',
    context: ['create_incident pages a team — must never run without explicit consent.', 'Decision may arrive minutes or hours later, from UI, CLI or API.', 'Rejection must reach the model so it does not silently retry.'],
    decision: ['Tools declare requiresApproval; executor validates args, creates an approval bound to (run, tool_call_id), sets awaiting_approval, returns paused.', 'POST …/approvals/:id records the decision (only from pending) and re-schedules.', 'Rejected ⇒ APPROVAL_REJECTED with the reviewer comment is returned to the LLM.'],
    plus: ['No side effect without a recorded decision', 'Exact validated arguments are what the human sees and what runs', 'Waiting time excluded from the time budget'],
    minus: ['Approvals do not expire; no per-user attribution yet'],
    alternatives: ['Pre-authorisation — details unknown up front', 'Ask the LLM to confirm in text — not enforceable', 'Block the request — incompatible with long waits'],
  },
  {
    n: '0006',
    title: 'Provider-agnostic OpenAI-compatible LLM adapter',
    context: ['Need reliable function calling, low cost and regional reachability from the edge.', 'DeepSeek thinking mode is on by default and requires reasoning_content to be echoed in tool loops.'],
    decision: ['Minimal LLMProvider interface; one OpenAICompatibleProvider (base URL, model, key, extra body).', 'Default DeepSeek deepseek-flash with thinking disabled for latency.', 'Zod-validated responses; retryable vs. fatal error classification; tool_choice "none" for wrap-up.'],
    plus: ['Swap to OpenAI / Workers AI / AI Gateway by configuration only', 'Provider quirks isolated in one file'],
    minus: ['Non-OpenAI-compatible APIs need a second adapter'],
    alternatives: ['Workers AI binding only — weaker tool calling', 'Vendor SDKs — heavier, less control over timeouts'],
  },
  {
    n: '0007',
    title: 'Zod schemas as the single source of truth for tool contracts',
    context: ['Each tool needs: JSON Schema for the LLM, runtime input validation, output validation and TS types.', 'Maintaining four definitions invites drift.'],
    decision: ['defineTool({ input, output, requiresApproval, timeoutMs, maxRetries, execute }).', 'LLM schema = z.toJSONSchema(input); strict parse (unknown keys rejected, trimming, defaults).', 'Output parse failure ⇒ TOOL_OUTPUT_INVALID (not retried).'],
    plus: ['One change propagates everywhere at compile time', 'Structured issues fed back for self-correction', 'Protects the model from corrupted upstream data'],
    minus: ['Limited to what Zod can express as JSON Schema'],
    alternatives: ['Hand-written JSON Schema + Ajv — separate types drift', 'TypeScript types only — no runtime validation'],
  },
  {
    n: '0008',
    title: 'Return recoverable errors to the LLM, with budgets',
    context: ['Errors differ: infrastructure (5xx, timeouts), tool domain (not found, rejected), model mistakes (bad JSON, unknown tool).', 'Failing on everything is brittle; retrying everything loops forever.'],
    decision: ['Transient ⇒ retry in place with backoff and per-attempt timeout.', 'Permanent / exhausted ⇒ {ok:false, error} as the tool result; the model adapts.', 'Model mistakes ⇒ not executed, structured error, malformed budget; identical-call loop guard.', 'Limit reached ⇒ one tool-less wrap-up call for a partial answer.'],
    plus: ['Self-correction observed in production (SERVICE_NOT_FOUND ⇒ adapted)', 'Every failure mode is bounded', 'Searchable error codes in trace and outcome'],
    minus: ['Error text is visible to the model — must be safe and actionable'],
    alternatives: ['Fail fast on any error — brittle', 'Unlimited reprompts — runaway cost'],
  },
  {
    n: '0009',
    title: 'Harness-owned tool-call IDs and idempotency keys',
    context: ['Approvals and side effects are bound to tool-call IDs.', 'Providers may reuse IDs across turns — a new call could match an old approval.', 'Alarm retries or crashes can re-execute a step.'],
    decision: ['Re-key every tool call as call_<step>_<index>_<rand> before persisting or emitting.', 'UNIQUE(run_id, tool_call_id) on approvals.', 'Incidents: idempotency_key = runId:toolCallId, INSERT … ON CONFLICT DO NOTHING.'],
    plus: ['Exactly one approval per call; ≤ 1 incident per approved call', 'Consistent IDs across messages, events and approvals'],
    minus: ['Read-only tools may re-run after a crash (harmless)'],
    alternatives: ['Trust provider IDs — unsafe', 'Transactional step — tools are outside the DB'],
    image: 'data-model',
  },
  {
    n: '0010',
    title: 'Polling instead of streaming for run progress',
    context: ['UI and CLI need near-real-time progress, approvals and final answers.', 'Execution runs in a Durable Object, decoupled from the client request.'],
    decision: ['UI polls GET /runs/:id every 1.5 s; CLI every 1 s; ?after=<seq> for incremental events.', 'Polling stops at terminal states.'],
    plus: ['Stateless, proxy-friendly, survives restarts with no reconnection logic', 'Ordered seq makes incremental fetches exact'],
    minus: ['≤ 1.5 s latency; no token streaming'],
    alternatives: ['SSE from the Worker — still needs pub/sub', 'WebSockets on the DO — best UX; planned future work'],
  },
  {
    n: '0011',
    title: 'Deterministic testing with a scripted LLM and real D1',
    context: ['Failure paths (malformed output, timeouts, retries, approval races, limits) cannot be triggered on demand with a real LLM.', 'SQL semantics must be tested on real SQLite.'],
    decision: ['ScriptedLLM: canned replies, errors, hangs, request assertions.', 'In-memory stores loaded from the production dataset; injected sleep and clock.', 'Miniflare (workerd + real D1) for SQL and the full approval loop; HTTP tests via app.request().'],
    plus: ['67 tests in ~1 s, no network, run in CI on every push', 'Manual e2e with a mock LLM + production smoke tests with DeepSeek'],
    minus: ['DO alarm path covered by manual e2e, not automated tests'],
    alternatives: ['vitest-pool-workers for all — slower, version-coupled', 'Recorded LLM responses — brittle, cannot cover rare failures'],
  },
  {
    n: '0012',
    title: 'Graceful wrap-up when an execution limit is reached',
    context: ['Production test: maxSteps = 1 stopped right after useful tool results — the user only saw an error.', 'A safety stop should not discard evidence that has already been paid for.'],
    decision: ['On MAX_STEPS / MAX_DURATION: one extra LLM call with tool_choice "none" and a "answer from what you have" prompt.', 'Unexecuted tool calls get a synthetic NOT_EXECUTED result first (keeps the history valid).', 'Own timeout, no retry; failure is traced and ignored. Run still ends limit_exceeded, final_answer = partial answer.'],
    plus: ['Every limited run still yields a useful, clearly-labelled partial answer', 'Limit stays enforced: no tools, no loop, not counted as a step'],
    minus: ['At most one extra LLM call (cost / latency) on limited runs only'],
    alternatives: ['Hard stop with an error — wastes evidence', 'Reserve the last step for answering — hides the limit; no help for time budget', 'Template summary without LLM — raw data, not an answer'],
  },
];

for (const a of ADR_SLIDES) {
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, `ADR-${a.n} · Accepted`, a.title);
  const top = 1.4;
  const consequences = [...a.plus.map((t) => ['+', t]), ...a.minus.map((t) => ['−', t])];
  if (a.image) {
    const lw = 5.7;
    card(s, { x: 0.5, y: top, w: lw, h: 1.7, title: 'Context', color: T.ocean, items: a.context, fontSize: 11.5 });
    card(s, { x: 0.5, y: top + 1.8, w: lw, h: 2.05, title: 'Decision', color: T.navy, items: a.decision, fontSize: 12, fill: T.soft });
    card(s, { x: 0.5, y: top + 3.95, w: lw, h: 1.4, title: 'Alternatives rejected', color: T.muted, items: a.alternatives, fontSize: 11 });
    const rx = 0.5 + lw + 0.3;
    const rw = W - rx - 0.5;
    s.addShape(pptx.ShapeType.rect, { x: rx, y: top, w: rw, h: 3.4, fill: { color: 'FFFFFF' }, line: { color: T.line, width: 0.75 } });
    picture(s, a.image, { x: rx + 0.1, y: top + 0.1, w: rw - 0.2, h: 3.2 });
    card(s, { x: rx, y: top + 3.5, w: rw, h: 1.85, title: 'Consequences', color: T.blue, items: consequences, fontSize: 12 });
  } else {
    const lw = 6.3;
    card(s, { x: 0.5, y: top, w: lw, h: 2.0, title: 'Context', color: T.ocean, items: a.context, fontSize: 13 });
    card(s, { x: 0.5, y: top + 2.15, w: lw, h: 3.2, title: 'Decision', color: T.navy, items: a.decision, fontSize: 13.5, fill: T.soft });
    const rx = 0.5 + lw + 0.3;
    const rw = W - rx - 0.5;
    card(s, { x: rx, y: top, w: rw, h: 2.75, title: 'Consequences', color: T.blue, items: consequences, fontSize: 13.5 });
    card(s, { x: rx, y: top + 2.9, w: rw, h: 2.45, title: 'Alternatives considered', color: T.muted, items: a.alternatives, fontSize: 13.5 });
  }
}
// ------------------------------------------------------------------ diagram appendix
for (const [name, title] of [
  ['step-flow', 'AgentHarness.step() — execution flow'],
  ['state-machine', 'Run lifecycle'],
  ['data-model', 'Data model (D1)'],
]) {
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, 'Appendix', title);
  picture(s, name, { x: 0.3, y: 1.35, w: W - 0.6, h: H - FOOT - 1.45 });
}

// ------------------------------------------------------------------ verification
{
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, 'Evidence', 'Verification in production (DeepSeek, agent-harness.arnozeng.com)');
  const head = ['Scenario', 'Expected', 'Observed'].map((t) => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: T.navy } } }));
  const rows = [
    ['Slow logins (auth-service)', 'Completed with a runbook-based answer', 'Completed in 3 steps; root cause session-cache memory (kb-003)'],
    ['Outage → approve incident', 'Pause, then create exactly one incident', 'Incident created after approval; model self-corrected SERVICE_NOT_FOUND'],
    ['Outage → reject incident', 'No incident; rejection reason reaches the LLM', 'No incident; model did not retry and explained the alternative'],
    ['payments-api + legacy-billing', 'Retry then success; timeouts bounded', 'Success on attempt 2; 3 × 3 s timeouts, run still completed'],
    ['Max steps = 1', 'Limit guard + partial answer', 'MAX_STEPS_EXCEEDED with a best-effort partial answer'],
    ['Automated suite', 'Deterministic, offline', '67 tests pass in ~1 s; CI green on every push'],
  ].map((r, i) =>
    r.map((t, j) => ({ text: t, options: { fill: { color: i % 2 ? T.zebra : 'FFFFFF' }, bold: j === 0, color: j === 2 ? T.blue : T.text } })),
  );
  s.addTable([head, ...rows], {
    x: 0.5,
    y: 1.45,
    w: W - 1,
    colW: [3.2, 4.0, 5.13],
    fontFace: T.font,
    fontSize: 12,
    border: { type: 'solid', color: T.line, pt: 0.5 },
    rowH: 0.62,
    valign: 'middle',
    margin: [0.04, 0.1, 0.04, 0.1],
  });
}

// ------------------------------------------------------------------ limitations / next
{
  const s = pptx.addSlide({ masterName: 'CONTENT' });
  header(s, 'Outlook', 'Known limitations and next decisions');
  card(s, {
    x: 0.5,
    y: 1.45,
    w: 6.0,
    h: 5.3,
    title: 'Limitations',
    color: T.red,
    items: ['Polling, no token streaming', 'Keyword knowledge-base search', 'Single shared access token; no per-user approval attribution', 'Approvals never expire; no notifications', 'No context compaction for long runs', 'Mock external systems'],
  });
  card(s, {
    x: 6.83,
    y: 1.45,
    w: 6.0,
    h: 5.3,
    title: 'Candidate future ADRs',
    color: T.navy,
    items: [
      ['Streaming:', 'WebSocket hibernation on the run Durable Object'],
      ['Identity:', 'Cloudflare Access / OAuth, RBAC for approvers'],
      ['Policy:', 'approval TTL, two-person rule for critical, Slack approvals'],
      ['Retrieval:', 'Workers AI embeddings + Vectorize'],
      ['Cost control:', 'per-user rate limits and token budgets'],
      ['Resilience:', 'model fallback chain + circuit breaker'],
      ['Telemetry:', 'OpenTelemetry spans per step / tool'],
    ],
  });
}

const out = join(root, 'docs/adr/agent-harness-adr.pptx');
await pptx.writeFile({ fileName: out });
console.log(`Wrote ${out}`);
