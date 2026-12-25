# 2. Cloudflare Workers + D1 as the platform

- Status: Accepted
- Date: 2026-12-25

## Context

The deliverable must be a real, publicly reachable system: a backend API, a web UI, persistent state, and a custom domain. It should be cheap to run, quick to deploy, and easy for an evaluator to try. The team is one person, so there should be no servers or containers to operate.

## Decision

Deploy a single Cloudflare Worker that:

- serves the React SPA as **Workers static assets** (`not_found_handling: single-page-application`, `run_worker_first: ["/api/*"]`);
- serves the REST API with **Hono**;
- stores all relational state in **D1** (SQLite);
- runs background execution with **Durable Objects** ([ADR-0003](0003-durable-object-per-run.md)).

The custom domain is `agent-harness.arnozeng.com`, attached through a Worker Custom Domain.

## Consequences

- There is one deploy command (`npm run deploy`), one origin (no CORS), and TLS is automatic.
- D1 provides SQL constraints (`CHECK`, `UNIQUE`) and conditional updates. The safety design relies on them ([ADR-0009](0009-harness-owned-ids-and-idempotency.md)).
- Workers runtime constraints apply: per-invocation CPU limits, and no long-lived in-memory state in the stateless Worker. Waiting on the LLM's network response does not count as CPU time.
- Some vendor lock-in at the edges, mitigated by keeping the harness core platform-agnostic ([ADR-0004](0004-persisted-step-state-machine.md)).

## Alternatives considered

- **Cloudflare Pages + Pages Functions.** Works, but Cloudflare now steers new full-stack projects to Workers with static assets, and Durable Object bindings are simpler there.
- **Node.js server + Postgres on a VM or PaaS.** More flexible, but needs server operations, a separate database host, and more cost for a demo-scale system.
- **Serverless functions + a managed queue (AWS Lambda/SQS).** Strong durability, but more moving parts and IAM setup than the assessment warrants.
