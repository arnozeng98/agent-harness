# 1. Record architecture decisions

- Status: Accepted
- Date: 2026-12-25

## Context

The harness makes several non-obvious design choices: execution model, persistence, approval semantics, and error policy. Reviewers and future maintainers need to know *why* each choice was made, and which alternatives were rejected. A single report mixes rationale with description and goes stale.

## Decision

Record each significant decision as a short, numbered, immutable ADR in `docs/adr/`. Each ADR has these sections: Context, Decision, Consequences, Alternatives considered. A decision is changed by a new ADR that supersedes the old one.

## Consequences

- The rationale is versioned with the code and can be reviewed in pull requests.
- The [TSD](../tsd.md) describes *what* the system is; the ADRs explain *why*.
- Writing a new ADR adds a little process overhead for each significant change.
