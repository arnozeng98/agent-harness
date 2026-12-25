-- Agent harness state: runs, conversation messages, trace events and approvals.

CREATE TABLE runs (
  id                TEXT PRIMARY KEY,
  objective         TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'limit_exceeded')),
  model             TEXT NOT NULL,
  step_count        INTEGER NOT NULL DEFAULT 0,
  max_steps         INTEGER NOT NULL,
  max_duration_ms   INTEGER NOT NULL,
  active_ms         INTEGER NOT NULL DEFAULT 0,
  malformed_count   INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  final_answer      TEXT,
  error_code        TEXT,
  error_message     TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  completed_at      TEXT
);
CREATE INDEX idx_runs_created_at ON runs (created_at DESC);

-- LLM conversation (OpenAI chat format) used to rebuild context on every step.
CREATE TABLE messages (
  run_id            TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,
  role              TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
  content           TEXT,
  tool_calls_json   TEXT,
  tool_call_id      TEXT,
  reasoning_content TEXT,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);

-- Append-only execution trace (LLM calls, tool attempts, validation errors, approvals, limits).
CREATE TABLE events (
  run_id      TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  type        TEXT NOT NULL,
  level       TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  summary     TEXT NOT NULL,
  data_json   TEXT,
  duration_ms INTEGER,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE approvals (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  tool_call_id TEXT NOT NULL,
  tool_name    TEXT NOT NULL,
  args_json    TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  comment      TEXT,
  created_at   TEXT NOT NULL,
  decided_at   TEXT,
  UNIQUE (run_id, tool_call_id)
);
CREATE INDEX idx_approvals_run ON approvals (run_id);

-- Mock external systems used by the tools.

CREATE TABLE kb_documents (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  category   TEXT NOT NULL,
  tags       TEXT NOT NULL,
  content    TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE services (
  name           TEXT PRIMARY KEY,
  display_name   TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance')),
  description    TEXT NOT NULL,
  owner_team     TEXT NOT NULL,
  region         TEXT NOT NULL,
  latency_p95_ms INTEGER NOT NULL,
  error_rate     REAL NOT NULL,
  uptime_30d     REAL NOT NULL,
  dependencies   TEXT NOT NULL,
  status_message TEXT NOT NULL,
  -- Fault injection for demos/tests: 'none' | 'flaky' (fails first attempt) | 'timeout' (never answers in time)
  simulate       TEXT NOT NULL DEFAULT 'none' CHECK (simulate IN ('none', 'flaky', 'timeout')),
  updated_at     TEXT NOT NULL
);

CREATE TABLE incidents (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  severity        TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status          TEXT NOT NULL DEFAULT 'open',
  run_id          TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_incidents_created_at ON incidents (created_at DESC);
