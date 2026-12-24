# 0012. Durable workflows on Postgres instead of Restate

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-23. Changes the Restate part of
[0002](0002-infra-and-licences.md).

## Context

ADR 0002 put Restate in the infrastructure for workflows. Two things were not weighed then:

- **Licence.** The Restate server is under the Business Source License 1.1 (not open source; not on
  our allowlist). Its grant allows production use except offering "a Public Restate Platform
  Service". EpochWeave lets customers define and run their own workflows; whether that counts is a
  legal question, and the licence was never recorded as an exception.
- **Fit.** Business workflows wait (approvals, days-long delays) far more than they compute. What
  matters is that a record change starts its workflows exactly once, runs respect the same tenant
  isolation and permissions as everything else, and a run can be explained step by step. The
  platform already has the pieces: a transactional outbox, an exactly-once inbox, row-level
  security, and a worker process.

## Decision

1. **Workflows run on Postgres** (`@ew/runtime/workflows`). A run stores the definition it started
   with, its trigger and its actor, under row-level security. Restate and its SDK are removed.
2. **Durability by replay.** Each wake-up replays the steps from the start; finished steps return
   their recorded output from the journal. Side effects are replay-safe: creates use an id derived
   from the run and step (a second create fails on the id and the existing record is used);
   updates and transitions are skipped when the record's version moved since the step started.
   Plain `command` steps run at least once.
3. **Triggers** are event handlers: a record event starts matching runs in the event's inbox
   transaction (exactly once). A run acts as the person (or agent) who caused it; the changes it
   makes carry `via: {workflow, run, depth}`, and runs stop at depth 5 so workflows cannot trigger
   each other forever.
4. **Steps are typed data**; every formula is type-checked by the logic engine when the workflow is
   saved, with the trigger record, earlier outputs, `item` and `today` in scope.
5. **Waiting**: delays set a wake time; approvals and forms create tasks for roles or people, with
   optional time-outs. Runs are leased, so several workers can share the work.

## Consequences

- One stateful service fewer; workflow state is backed up, isolated and queried like the rest.
- Throughput is bounded by Postgres, which suits business automation; a high-volume event pipeline
  would need a different tool. The engine sits behind commands and handlers, so it can be replaced.
- Schedules and webhooks (WP-14b) follow the metadata: synced right after each change and healed
  by the worker from a per-workspace sync version. Schedules fire in the workflow's or the
  workspace's time zone, once per due time (missed times after downtime fire once). Webhooks are
  HMAC-signed over `${timestamp}.${body}` with a per-workflow secret sealed at rest, refuse stale
  timestamps, and start one run per delivery id. Scheduled and webhook runs act as the person who
  last saved the workflow.
- Still to come: module-event triggers (WP-16), email, message and HTTP steps (WP-32), AI steps
  (WP-26).
- Similar licence review is due for the PowerSync service (see progress.md, open problems).
