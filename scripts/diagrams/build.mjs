// Diagrams as code: generates docs/architecture.drawio and (with --export) PNG/SVG images in docs/images/.
//
//   node scripts/diagrams/build.mjs            # write the .drawio file
//   node scripts/diagrams/build.mjs --export   # also export every page via the draw.io desktop CLI
//   node scripts/diagrams/build.mjs --export --no-titles   # title-less PNGs for slides (docs/images/slides)
//
// Visual language follows the AWS Architecture Icons guidelines (category-coloured icon tiles with white glyphs,
// labelled groups with a corner icon, numbered flow markers + legend). Icons: Tabler Icons (MIT) and
// Simple Icons (CC0) brand marks.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as si from 'simple-icons';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const NO_TITLES = process.argv.includes('--no-titles');
const require = createRequire(import.meta.url);
const tablerDir = join(dirname(require.resolve('@tabler/icons/package.json')), 'icons/outline');

// ------------------------------------------------------------------ palette
const C = {
  ink: '#232F3E',
  text: '#16191F',
  muted: '#545B64',
  line: '#545B64',
  cloudflare: '#F38020',
  harness: '#3B48CC',
  ai: '#01A88D',
  human: '#DD344C',
  storage: '#7AA116',
  client: '#232F3E',
  ok: '#1D8102',
  warn: '#D97706',
  bad: '#D13212',
};

// ------------------------------------------------------------------ icons
const svgUri = (svg) => `data:image/svg+xml,${Buffer.from(svg).toString('base64')}`;

function tabler(name, color) {
  const raw = readFileSync(join(tablerDir, `${name}.svg`), 'utf8');
  const inner = raw.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="${color}"/>` +
      `<g transform="translate(13 13) scale(1.5833)" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`,
  );
}

function brand(slug, { tile = '#FFFFFF', glyph } = {}) {
  const icon = Object.values(si).find((i) => i && i.slug === slug);
  if (!icon) throw new Error(`simple-icons: ${slug} not found`);
  const fill = glyph ?? `#${icon.hex}`;
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="0.75" y="0.75" width="62.5" height="62.5" rx="10" fill="${tile}" stroke="#D5DBDB" stroke-width="1.5"/>` +
      `<g transform="translate(14 14) scale(1.5)"><path d="${icon.path}" fill="${fill}"/></g></svg>`,
  );
}

// ------------------------------------------------------------------ drawio builder
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(id, name, w, h) {
  const cells = [];
  let n = 0;
  const add = (xml) => cells.push(xml);
  const api = {
    v(label, x, y, width, height, style, parent = '1') {
      const cid = `${id}-${++n}`;
      add(`<mxCell id="${cid}" value="${esc(label)}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="${x}" y="${y}" width="${width}" height="${height}" as="geometry"/></mxCell>`);
      return cid;
    },
    e(src, dst, label = '', style = '', points = [], labelX = 0) {
      const cid = `${id}-${++n}`;
      const pts = points.length ? `<Array as="points">${points.map(([x, y]) => `<mxPoint x="${x}" y="${y}"/>`).join('')}</Array>` : '';
      add(
        `<mxCell id="${cid}" value="${esc(label)}" style="edgeStyle=orthogonalEdgeStyle;rounded=1;arcSize=8;html=1;endArrow=blockThin;endFill=1;endSize=6;strokeColor=${C.line};strokeWidth=1.5;fontSize=10;fontColor=${C.muted};labelBackgroundColor=#FFFFFF;${style}" edge="1" parent="1" source="${src}" target="${dst}"><mxGeometry${labelX ? ` x="${labelX}"` : ''} relative="1" as="geometry">${pts}</mxGeometry></mxCell>`,
      );
      return cid;
    },
    /** Free polyline through exact points (no terminals) so connectors can avoid icon labels. */
    line(points, label = '', style = '', labelX = 0) {
      const cid = `${id}-${++n}`;
      const [first, ...rest] = points;
      const last = rest.pop();
      const mid = rest.length ? `<Array as="points">${rest.map(([x, y]) => `<mxPoint x="${x}" y="${y}"/>`).join('')}</Array>` : '';
      add(
        `<mxCell id="${cid}" value="${esc(label)}" style="edgeStyle=none;rounded=1;arcSize=10;html=1;endArrow=blockThin;endFill=1;endSize=6;strokeColor=${C.line};strokeWidth=1.5;fontSize=10;fontColor=${C.muted};labelBackgroundColor=#FFFFFF;${style}" edge="1" parent="1"><mxGeometry${labelX ? ` x="${labelX}"` : ''} relative="1" as="geometry"><mxPoint x="${first[0]}" y="${first[1]}" as="sourcePoint"/><mxPoint x="${last[0]}" y="${last[1]}" as="targetPoint"/>${mid}</mxGeometry></mxCell>`,
      );
      return cid;
    },
    /** Icon tile with a two-line label underneath (AWS style). */
    icon(image, title, sub, x, y, size = 56) {
      const label = `<b>${title}</b>${sub ? `<br><font style="font-size:10px" color="${C.muted}">${sub}</font>` : ''}`;
      return api.v(label, x, y, size, size, `shape=image;html=1;verticalLabelPosition=bottom;verticalAlign=top;labelPosition=center;align=center;aspect=fixed;imageAspect=0;image=${image};fontSize=12;fontColor=${C.text};spacingTop=2;`);
    },
    /** Group box with a corner icon and coloured title (AWS group style). */
    group(title, x, y, width, height, color, image, dashed = false, fill = 'none') {
      const g = api.v(title, x, y, width, height, `rounded=0;html=1;whiteSpace=wrap;fillColor=${fill};strokeColor=${color};strokeWidth=1.5;${dashed ? 'dashed=1;dashPattern=6 4;' : ''}verticalAlign=top;align=left;spacingLeft=${image ? 36 : 10};spacingTop=5;fontStyle=1;fontSize=13;fontColor=${color};`);
      if (image) api.v('', x + 6, y + 5, 24, 24, `shape=image;html=1;aspect=fixed;imageAspect=0;image=${image};`);
      return g;
    },
    badge(num, x, y, color = C.ink) {
      return api.v(String(num), x, y, 22, 22, `ellipse;html=1;fillColor=${color};strokeColor=#FFFFFF;strokeWidth=2;fontColor=#FFFFFF;fontStyle=1;fontSize=11;align=center;verticalAlign=middle;`);
    },
    title(text, sub) {
      // Slide exports omit the in-diagram title: the slide already has one, and the diagram gets more room.
      if (NO_TITLES) return;
      api.v(text, 40, 18, 1200, 34, `text;html=1;fontSize=22;fontStyle=1;fontColor=${C.ink};align=left;verticalAlign=middle;`);
      if (sub) api.v(sub, 40, 52, 1400, 22, `text;html=1;fontSize=12;fontColor=${C.muted};align=left;verticalAlign=middle;`);
    },
    xml() {
      return `<diagram id="${id}" name="${esc(name)}"><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${w}" pageHeight="${h}" background="#FFFFFF" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('')}</root></mxGraphModel></diagram>`;
    },
  };
  return api;
}

const I = {
  operator: tabler('user-check', C.human),
  terminal: tabler('terminal-2', C.client),
  react: brand('react', { glyph: '#149ECA' }),
  postman: brand('postman'),
  cloudflare: brand('cloudflare'),
  workers: brand('cloudflareworkers'),
  hono: brand('hono'),
  assets: tabler('world-www', C.cloudflare),
  durable: tabler('box', C.cloudflare),
  alarm: tabler('alarm', C.cloudflare),
  d1: tabler('database', C.cloudflare),
  logs: tabler('file-analytics', C.cloudflare),
  harness: tabler('route', C.harness),
  stateMachine: tabler('arrows-split', C.harness),
  llmClient: tabler('sparkles', C.harness),
  guards: tabler('shield-check', C.harness),
  toolExec: tabler('tool', C.harness),
  approval: tabler('hand-stop', C.human),
  trace: tabler('list-details', C.harness),
  registry: tabler('apps', C.storage),
  deepseek: brand('deepseek'),
  external: tabler('cloud-computing', C.ai),
  clients: tabler('users', C.client),
};

// ================================================================== Page 1: system architecture
const p1 = page('arch', '1. System architecture', 1700, 900);
p1.title('Agent Harness — System Architecture', 'Ops assistant on Cloudflare: one Worker serves the SPA + REST API; each run is executed by its own Durable Object; all state, history and traces live in D1.');

// Clients (icon centres x=141)
p1.group('Clients', 40, 100, 200, 540, C.client, I.clients);
p1.icon(I.operator, 'Operator', 'human-in-the-loop', 113, 140);
p1.icon(I.react, 'Web UI', 'React 19 + Mantine', 113, 260);
p1.icon(I.terminal, 'CLI', 'node cli/agent.ts', 113, 390);
p1.icon(I.postman, 'Postman', 'REST collection', 113, 520);

p1.group('Cloudflare global network  ·  agent-harness.arnozeng.com', 280, 100, 1080, 760, C.cloudflare, I.cloudflare);

// Worker (icon centres x=425)
p1.group('Worker', 310, 215, 230, 295, C.cloudflare, I.workers, true);
p1.icon(I.assets, 'Static assets', 'React SPA · dist/client', 397, 260);
p1.icon(I.hono, 'Hono REST API', '/api/* · Zod · auth', 397, 390);

// D1 (centre x=429, y=672)
p1.icon(I.d1, 'D1 (SQLite)', 'runs · messages · events · approvals<br>services · kb_documents · incidents', 397, 640, 64);

// Durable Object
p1.group('RunExecutor  ·  Durable Object (one per run)', 580, 150, 760, 580, C.cloudflare, I.durable, true);
p1.icon(I.alarm, 'alarm()', 'one step per alarm', 615, 240);
p1.v(
  `<div style="font-size:10px;color:${C.muted};text-align:left;line-height:1.45">continue ⇒ re-arm<br>paused / done ⇒ stop<br>throw ⇒ retry ×3</div>`,
  598,
  340,
  110,
  60,
  'text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;',
);

// AgentHarness core (3 rows; icon centres x = 818 / 1028 / 1218)
p1.group('AgentHarness  ·  platform-agnostic core', 730, 185, 590, 525, C.harness, I.harness, true, '#F4F6FF');
p1.icon(I.stateMachine, 'Step state machine', 'one LLM call | one tool batch', 790, 240);
p1.icon(I.llmClient, 'LLM client', 'timeout · retry · re-key ids', 1000, 240);
p1.icon(I.toolExec, 'Tool executor', 'Zod in → execute → Zod out', 790, 420);
p1.icon(I.approval, 'Approval gate', 'create_incident ⇒ pause', 1000, 420);
p1.icon(I.guards, 'Guards', 'steps · time · loop · malformed', 1190, 420);
p1.icon(I.registry, 'Tool registry', '3 tools · JSON Schema', 790, 590);
p1.icon(I.trace, 'Trace emitter', 'ordered events + JSON logs', 1190, 590);

p1.icon(I.logs, 'Workers Logs', 'structured JSON · queryable', 1190, 750);

// Third-party LLM (centre y=268)
p1.group('Third-party LLM', 1390, 190, 280, 200, C.ai, I.external, true);
p1.icon(I.deepseek, 'DeepSeek API', 'deepseek-flash · OpenAI-compatible', 1500, 238, 60);

// ---- connectors (explicit polylines that stay clear of labels)
const red = `strokeColor=${C.human};fontColor=${C.human};dashed=1;`;
p1.line([[141, 232], [141, 258]], '', red); // operator -> web ui
p1.line([[169, 288], [397, 288]], 'GET /  (SPA)', 'dashed=1;', -0.35); // web ui -> assets
p1.line([[169, 304], [290, 304], [290, 418], [397, 418]]); // web ui -> api
p1.line([[169, 418], [397, 418]], 'HTTPS  /api/*', '', 0.45); // cli -> api
p1.line([[169, 548], [290, 548], [290, 418]], '', 'endArrow=none;'); // postman -> bus
p1.line([[453, 418], [560, 418], [560, 268], [615, 268]], 'schedule(runId)', '', 0.15); // api -> DO alarm
p1.line([[425, 492], [425, 640]], 'read state & trace', '', 0.1); // api -> D1
p1.line([[671, 268], [790, 268]], 'step()'); // alarm -> state machine
p1.line([[846, 268], [1000, 268]], 'messages'); // sm -> llm client
p1.line([[1056, 268], [1500, 268]], 'chat/completions + tool schemas', '', 0.3); // llm client -> deepseek
p1.line([[818, 334], [818, 420]], 'tool calls', '', 0); // sm -> tool executor
p1.line([[846, 448], [1000, 448]], 'gated call'); // executor -> approval
p1.line([[818, 514], [818, 590]]); // executor -> registry
p1.line([[790, 285], [712, 285], [712, 672], [461, 672]], 'load / persist state', '', 0.55); // sm -> D1
p1.line([[790, 618], [745, 618], [745, 694], [461, 694]], 'mock systems', '', 0.6); // registry -> D1
p1.line([[1218, 684], [1218, 750]], 'logs', 'dashed=1;', 0); // trace -> workers logs

// ---- numbered flow markers
p1.badge(1, 228, 406);
p1.badge(2, 549, 378);
p1.badge(3, 716, 243);
p1.badge(4, 1260, 243);
p1.badge(5, 760, 366);
p1.badge(6, 1059, 405, C.human);
p1.badge(6, 152, 234, C.human);
p1.badge(7, 414, 604);
p1.badge(8, 1236, 700);

// ---- legend
p1.group('Request flow', 1390, 420, 280, 440, C.ink, null, false, '#FAFAFA');
const steps = [
  ['1', 'Client submits an objective (POST /api/runs → 202)', C.ink],
  ['2', 'Worker schedules the run on its own Durable Object', C.ink],
  ['3', 'Each alarm runs one step; state is loaded from and persisted to D1', C.ink],
  ['4', 'LLM is called with the tool JSON Schemas (timeout + retry)', C.ink],
  ['5', 'Tool calls are validated and executed against the mock systems', C.ink],
  ['6', 'create_incident pauses the run until the operator approves or rejects', C.human],
  ['7', 'UI / CLI poll the run state and ordered trace', C.ink],
  ['8', 'Structured JSON logs flow to Workers Logs', C.ink],
];
p1.v(
  `<div style="font-size:11px;line-height:1.4;color:${C.text};text-align:left">${steps
    .map(([num, t, c]) => `<div style="margin-bottom:8px;padding-left:26px;text-indent:-26px"><span style="display:inline-block;width:18px;height:18px;line-height:18px;border-radius:9px;background:${c};color:#fff;text-align:center;font-weight:bold;font-size:10px;margin-right:8px;text-indent:0">${num}</span>${t}</div>`)
    .join('')}</div>`,
  1402,
  455,
  258,
  310,
  'text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;',
);
const legend = [
  ['Cloudflare product', C.cloudflare],
  ['Harness component', C.harness],
  ['Third-party service', C.ai],
  ['Human-in-the-loop', C.human],
  ['Tool / mock system', C.storage],
];
p1.v(
  `<div style="font-size:10px;line-height:1.75;color:${C.muted};text-align:left">${legend
    .map(([t, c]) => `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${c};margin-right:6px"></span>${t}`)
    .join('<br>')}</div>`,
  1402,
  765,
  258,
  90,
  'text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;',
);


// ================================================================== Page 2: step flow
const p2 = page('step', '2. Agent step flow', 1500, 1120);
p2.title('AgentHarness.step(runId) — one unit of work per Durable Object alarm', 'Terminal / paused transitions are conditional UPDATEs that also write counters, so a concurrent cancel always wins and readers never see stale metrics.');
const F = {
  start: `ellipse;html=1;fillColor=${C.ink};strokeColor=${C.ink};fontColor=#FFFFFF;fontSize=11;fontStyle=1;`,
  task: `rounded=1;arcSize=12;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor=${C.harness};strokeWidth=1.5;fontColor=${C.text};fontSize=11;`,
  dec: `rhombus;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor=${C.muted};strokeWidth=1.5;fontColor=${C.text};fontSize=10;`,
  out: (c) => `rounded=1;arcSize=30;whiteSpace=wrap;html=1;fillColor=${c};strokeColor=${c};fontColor=#FFFFFF;fontSize=11;`,
  msg: (c) => `shape=note;size=10;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor=${c};strokeWidth=1.5;fontColor=${C.text};fontSize=10;`,
  neutral: `rounded=1;arcSize=30;whiteSpace=wrap;html=1;fillColor=#F2F3F3;strokeColor=#AAB7B8;fontColor=${C.text};fontSize=11;`,
};
const a0 = p2.v('alarm', 80, 110, 80, 40, F.start);
const a1 = p2.v('Load run + messages from D1', 40, 180, 160, 44, F.task);
const d0 = p2.v('status = running?', 50, 250, 140, 70, F.dec);
const stopNo = p2.v('return paused / finished', 250, 260, 160, 50, F.neutral);
const d1t = p2.v('activeMs ≥ time budget?', 50, 350, 140, 70, F.dec);
const wrap1 = p2.v('wrap-up call (tool-less)<br><b>limit_exceeded</b><br>MAX_DURATION_EXCEEDED', 240, 352, 180, 66, F.out(C.warn));
const d2 = p2.v('pending tool calls on last assistant msg?', 50, 450, 140, 90, F.dec);

p2.group('Tool batch — for each pending call, in order', 470, 440, 950, 600, C.harness, I.toolExec, true, '#F4F6FF');
const t1 = p2.v('JSON.parse args → registry lookup → Zod input', 500, 473, 260, 45, F.task);
const td1 = p2.v('valid?', 800, 463, 90, 65, F.dec);
const tErr = p2.v('tool msg INVALID_JSON | UNKNOWN_TOOL | INVALID_ARGUMENTS · malformed++', 930, 478, 260, 60, F.msg(C.bad));
const tg = p2.v('identical call already made ≥ 2×?', 500, 565, 260, 60, F.dec);
const tGuard = p2.v('tool msg REPEATED_TOOL_CALL (guard_triggered)', 800, 570, 220, 50, F.msg(C.warn));
const ta = p2.v('requires approval?', 500, 655, 260, 60, F.dec);
const tas = p2.v('approval status', 800, 650, 120, 70, F.dec);
const tPause = p2.v('create approval (pending)<br><b>awaiting_approval</b> · return paused', 990, 645, 210, 70, F.out(C.human));
const tRej = p2.v('tool msg APPROVAL_REJECTED (+ reviewer comment)', 990, 740, 210, 50, F.msg(C.bad));
const tx = p2.v('withRetry( withTimeout( execute ) ) on transient / timeout', 500, 755, 260, 60, F.task);
const tv = p2.v('Zod output valid?', 500, 845, 260, 55, F.dec);
const tOk = p2.v('tool msg {ok:true, result}', 800, 850, 180, 45, F.msg(C.ok));
const tFail = p2.v('tool msg TIMEOUT | TOOL_OUTPUT_INVALID | …', 800, 930, 220, 50, F.msg(C.bad));
const tm = p2.v('malformed > budget?', 1070, 865, 120, 70, F.dec);
const tMal = p2.v('<b>failed</b><br>TOO_MANY_MALFORMED', 1230, 875, 160, 50, F.out(C.bad));
const tCont = p2.v('return continue', 1230, 965, 160, 40, F.neutral);

const d3 = p2.v('stepCount ≥ maxSteps?', 50, 580, 140, 70, F.dec);
const lim2 = p2.v('wrap-up call (tool-less)<br><b>limit_exceeded</b><br>MAX_STEPS_EXCEEDED', 240, 582, 180, 66, F.out(C.warn));
const l1 = p2.v('call LLM · withTimeout + withRetry (429 / 5xx / timeout / malformed body)', 30, 690, 180, 70, F.task);
const lFail = p2.v('<b>failed</b> (4xx or retries exhausted)<br>LLM_HTTP_4xx / LLM_TIMEOUT', 250, 695, 200, 60, F.out(C.bad));
const d4 = p2.v('response has tool calls?', 50, 800, 140, 70, F.dec);
const lTools = p2.v('append assistant msg (re-keyed ids) · return continue', 240, 810, 200, 50, F.neutral);
const d5 = p2.v('non-empty content?', 50, 910, 140, 70, F.dec);
const lDone = p2.v('<b>completed</b><br>final answer', 260, 920, 150, 50, F.out(C.ok));
const lNudge = p2.v('malformed++ · append nudge (fail if over budget) · return continue', 30, 1010, 180, 60, F.msg(C.warn));

p2.e(a0, a1); p2.e(a1, d0); p2.e(d0, stopNo, 'no'); p2.e(d0, d1t, 'yes'); p2.e(d1t, wrap1, 'yes'); p2.e(d1t, d2, 'no');
p2.e(d2, t1, 'yes', 'exitX=1;exitY=0.5;entryX=0;entryY=0.5;');
p2.e(d2, d3, 'no');
p2.e(t1, td1); p2.e(td1, tErr, 'no'); p2.e(td1, tg, 'yes', 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;', [[845, 550], [630, 550]]);
p2.e(tg, tGuard, 'yes'); p2.e(tg, ta, 'no');
p2.e(ta, tas, 'yes'); p2.e(ta, tx, 'no');
p2.e(tas, tPause, 'none / pending'); p2.e(tas, tRej, 'rejected', 'exitX=0.5;exitY=1;entryX=0;entryY=0.5;', [[860, 765]]);
p2.e(tas, tx, 'approved', 'exitX=0.25;exitY=0.75;entryX=1;entryY=0.5;', [[830, 785]]);
p2.e(tx, tv); p2.e(tv, tOk, 'yes'); p2.e(tv, tFail, 'no / retries exhausted', 'exitX=0.5;exitY=1;entryX=0;entryY=0.5;', [[630, 955]]);
p2.e(tOk, tm); p2.e(tFail, tm, '', 'exitX=1;exitY=0.5;entryX=0.5;entryY=1;');
p2.e(tm, tMal, 'yes'); p2.e(tm, tCont, 'no', 'exitX=0.5;exitY=1;entryX=0;entryY=0.5;');
p2.e(d3, lim2, 'yes'); p2.e(d3, l1, 'no'); p2.e(l1, lFail); p2.e(l1, d4);
p2.e(d4, lTools, 'yes'); p2.e(d4, d5, 'no'); p2.e(d5, lDone, 'yes'); p2.e(d5, lNudge, 'no');

// ================================================================== Page 3: state machine
const p3 = page('state', '3. Run state machine', 1100, 640);
p3.title('Run lifecycle (runs.status)', 'Time spent in awaiting_approval does not count against the active-time budget. Terminal states are final.');
const S = (c) => `rounded=1;arcSize=40;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor=${c};strokeWidth=2;fontColor=${c};fontSize=13;fontStyle=1;`;
const s0 = p3.v('', 0, 250, 30, 30, `ellipse;html=1;fillColor=${C.ink};strokeColor=${C.ink};`);
const sRun = p3.v('running', 150, 230, 240, 70, S(C.harness));
const sWait = p3.v('awaiting_approval', 150, 460, 240, 70, S(C.human));
const sDone = p3.v('completed', 800, 110, 170, 55, S(C.ok));
const sFail = p3.v('failed', 800, 200, 170, 55, S(C.bad));
const sLim = p3.v('limit_exceeded<br><font style="font-size:10px;font-weight:normal">(+ partial answer)</font>', 800, 290, 170, 55, S(C.warn));
const sCan = p3.v('cancelled', 800, 460, 170, 55, S(C.muted));
p3.e(s0, sRun, 'POST /runs');
p3.e(sRun, sRun, 'step: LLM call / tool batch', 'exitX=0.25;exitY=0;entryX=0.75;entryY=0;', [[210, 180], [330, 180]]);
p3.e(sRun, sWait, 'tool requires approval', 'exitX=0.2;exitY=1;entryX=0.2;entryY=0;');
p3.e(sWait, sRun, 'approve / reject', 'exitX=0.8;exitY=0;entryX=0.8;entryY=1;');
const lbl = (text, x, y, w) => p3.v(text, x, y, w, 18, `text;html=1;fontSize=10;fontColor=${C.muted};align=left;verticalAlign=bottom;`);
p3.line([[390, 240], [500, 240], [500, 137], [800, 137]]);
lbl('final answer', 520, 117, 260);
p3.line([[390, 256], [520, 256], [520, 227], [800, 227]]);
lbl('LLM fatal · malformed budget · executor error', 540, 207, 260);
p3.line([[390, 272], [540, 272], [540, 317], [800, 317]]);
lbl('max steps · time budget (after wrap-up call)', 560, 297, 240);
p3.line([[390, 292], [440, 292], [440, 476], [800, 476]]);
lbl('POST /cancel', 600, 456, 200);
p3.line([[390, 505], [800, 505]]);
lbl('POST /cancel', 600, 485, 200);
// ================================================================== Page 4: data model
const p4 = page('erd', '4. Data model (D1)', 1500, 860);
p4.title('Data model — Cloudflare D1 (SQLite)', 'Agent state (top) and mock external systems (bottom). Sequence numbers are allocated atomically per run; UNIQUE constraints enforce one approval per tool call and one incident per approved call.');
const tbl = (name, color, cols, x, y, w = 270) => {
  const rowH = 22;
  const t = p4.v(name, x, y, w, 30 + cols.length * rowH, `swimlane;html=1;startSize=30;horizontal=1;childLayout=stackLayout;horizontalStack=0;resizeParent=1;collapsible=0;fillColor=${color};strokeColor=${color};fontColor=#FFFFFF;fontStyle=1;fontSize=13;swimlaneFillColor=#FFFFFF;rounded=1;arcSize=6;`);
  cols.forEach(([col, type, key], i) =>
    p4.v(
      `<b>${key ? `<font color="${C.warn}">${key}</font> ` : ''}${col}</b> <font color="${C.muted}">${type}</font>`,
      0,
      30 + i * rowH,
      w,
      rowH,
      `text;html=1;align=left;verticalAlign=middle;spacingLeft=10;fontSize=11;fontColor=${C.text};strokeColor=none;fillColor=none;`,
      t,
    ),
  );
  return t;
};
const runs = tbl('runs', C.harness, [
  ['id', 'TEXT', 'PK'],
  ['objective', 'TEXT'],
  ['status', 'TEXT · CHECK(6 states)'],
  ['model', 'TEXT'],
  ['step_count / max_steps', 'INTEGER'],
  ['active_ms / max_duration_ms', 'INTEGER'],
  ['malformed_count', 'INTEGER'],
  ['prompt_tokens / completion_tokens', 'INTEGER'],
  ['final_answer', 'TEXT'],
  ['error_code / error_message', 'TEXT'],
  ['created_at / updated_at / completed_at', 'TEXT'],
], 600, 110, 310);
const msgs = tbl('messages', C.harness, [
  ['run_id', 'TEXT', 'PK FK'],
  ['seq', 'INTEGER', 'PK'],
  ['role', 'system|user|assistant|tool'],
  ['content', 'TEXT'],
  ['tool_calls_json', 'TEXT'],
  ['tool_call_id', 'TEXT'],
  ['reasoning_content', 'TEXT'],
], 160, 110);
const evs = tbl('events', C.harness, [
  ['run_id', 'TEXT', 'PK FK'],
  ['seq', 'INTEGER', 'PK'],
  ['type', 'TEXT'],
  ['level', 'info|warn|error'],
  ['summary', 'TEXT'],
  ['data_json', 'TEXT'],
  ['duration_ms', 'INTEGER'],
], 160, 330);
const apps = tbl('approvals', C.human, [
  ['id', 'TEXT', 'PK'],
  ['run_id', 'TEXT', 'FK'],
  ['tool_call_id', 'TEXT · UNIQUE(run_id, tool_call_id)'],
  ['tool_name / args_json', 'TEXT'],
  ['status', 'pending|approved|rejected'],
  ['comment / decided_at', 'TEXT'],
], 1050, 110, 330);
p4.group('Mock external systems (seeded from data/*.json)', 160, 560, 1220, 270, C.storage, I.registry, true);
tbl('services', C.storage, [
  ['name', 'TEXT', 'PK'],
  ['status', 'TEXT · CHECK'],
  ['latency_p95_ms / error_rate', 'NUM'],
  ['owner_team / dependencies', 'TEXT'],
  ['simulate', 'none|flaky|timeout'],
], 200, 610);
tbl('kb_documents', C.storage, [
  ['id', 'TEXT', 'PK'],
  ['title / category', 'TEXT'],
  ['tags', 'TEXT (JSON)'],
  ['content', 'TEXT'],
], 560, 610);
const inc = tbl('incidents', C.storage, [
  ['id', 'TEXT (INC-…)', 'PK'],
  ['title / description', 'TEXT'],
  ['severity', 'low|medium|high|critical'],
  ['run_id', 'TEXT', 'FK*'],
  ['idempotency_key', 'TEXT · UNIQUE (runId:toolCallId)'],
], 920, 610, 330);
const rel = 'edgeStyle=entityRelationEdgeStyle;endArrow=ERmany;startArrow=ERmandOne;endFill=0;startFill=0;';
p4.e(runs, msgs, '1 : N', rel + 'exitX=0;exitY=0.15;entryX=1;entryY=0.15;');
p4.e(runs, evs, '1 : N', rel + 'exitX=0;exitY=0.6;entryX=1;entryY=0.15;');
p4.e(runs, apps, '1 : N', rel + 'exitX=1;exitY=0.15;entryX=0;entryY=0.15;');
p4.e(runs, inc, '1 : 0..N (logical)', rel.replace('ERmandOne', 'ERzeroToOne') + 'dashed=1;exitX=1;exitY=0.85;entryX=0;entryY=0.2;');

// ------------------------------------------------------------------ output
const xml = `<mxfile host="drawio" agent="agent-harness/scripts/diagrams/build.mjs" version="24.0.0">${[p1, p2, p3, p4].map((p) => p.xml()).join('')}</mxfile>\n`;
// The title-less variant is only an intermediate for slide images, so it goes to the temp dir.
const out = NO_TITLES ? join(tmpdir(), 'agent-harness-slides.drawio') : join(root, 'docs/architecture.drawio');
writeFileSync(out, xml);
console.log(`Wrote ${out}`);

if (process.argv.includes('--export')) {
  const candidates = [process.env.DRAWIO_BIN, join(process.env.LOCALAPPDATA ?? '', 'Programs/draw.io/draw.io.exe'), 'C:/Program Files/draw.io/draw.io.exe', '/Applications/draw.io.app/Contents/MacOS/draw.io', 'drawio'];
  const bin = candidates.find((c) => c && (c === 'drawio' || existsSync(c)));
  const imgDir = join(root, NO_TITLES ? 'docs/images/slides' : 'docs/images');
  mkdirSync(imgDir, { recursive: true });
  const names = ['architecture', 'step-flow', 'state-machine', 'data-model'];
  const formats = NO_TITLES
    ? [['png', ['--scale', '3', '--border', '10']]]
    : [
        ['png', ['--scale', '2', '--border', '20']],
        ['svg', ['--border', '20']],
      ];
  names.forEach((name, i) => {
    for (const [fmt, extra] of formats) {
      const target = join(imgDir, `${name}.${fmt}`);
      execFileSync(bin, ['--export', '--format', fmt, '--page-index', String(i + 1), ...extra, '--output', target, out], { stdio: 'inherit' });
    }
  });
}
