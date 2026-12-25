# 5. Human approval as a paused run state

- Status: Accepted
- Date: 2026-12-25

## Context

`create_incident` pages a team, so it must not run without explicit human approval. The approval may arrive seconds or hours later, from the UI, the CLI, or the API. The human must see exactly what will be executed, and a rejection must be communicated back to the model so it doesn't silently retry.

## Decision

- Tools declare `requiresApproval: true`.
- When the tool executor reaches such a call **after validating its arguments**, it creates an `approvals` row bound to `(run_id, tool_call_id)` with the validated `args`. It then emits `approval_requested`, moves the run `running → awaiting_approval` (a conditional update), and returns `paused`.
- `POST /runs/:id/approvals/:approvalId {decision, comment?}`:
  - checks that the approval belongs to the run, that the approval is `pending`, and that the run is `awaiting_approval`;
  - updates the approval with `… WHERE status='pending'`;
  - sets the run back to `running` and re-schedules it.
- On resume:
  - **approved**: the call executes with exactly the stored, validated arguments;
  - **rejected**: the model receives `{ok:false, error:{code:"APPROVAL_REJECTED", message:"… Do not retry it. Reason: <comment>"}}`, and the loop continues.
- Time spent in `awaiting_approval` is not counted against the run's active-time budget. A paused run can still be cancelled.

## Consequences

- No side effect can happen without a recorded human decision, and every decision is auditable (approval row + `approval_decided` event).
- The approval is bound to one call id. A different later call (with new arguments) needs a fresh approval.
- Non-gated calls in the same batch that come before the gated one have already executed. Calls after it wait.
- Approvals do not expire, and decisions are not attributed to a user identity (see the limitations in the [report](../report.md)).

## Alternatives considered

- **Approve before the run starts (pre-authorization).** The human cannot know the incident details in advance.
- **Ask the LLM to request confirmation in text.** This is not enforceable; the model could still call the tool.
- **Block the request thread until a decision arrives.** Incompatible with long waits and with the Workers request model.
